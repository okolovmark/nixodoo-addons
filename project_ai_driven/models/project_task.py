import math
import statistics
from collections import Counter, defaultdict

from markupsafe import escape

from odoo import Command, _, api, fields, models
from odoo.exceptions import AccessError, ValidationError
from odoo.osv import expression
from odoo.tools.misc import clean_context

from odoo.addons.project.models.project_task import CLOSED_STATES

from .project_pull_request import parse_single_pull_request_link
from .project_task_image_mixin import ImageMover
from .project_task_recurrence import is_next_occurrence_creation
from .project_task_testcase import TESTCASE_STATES

KANBAN_TESTCASE_STATES = ("not_run", "failed", "waiting")
# A Disputed case contradicts a requirement that outranks it: it does not hold the task back.
UNCOUNTED_TESTCASE_STATES = ("not_applicable", "disputed")
# The value of the context key under which core creates the tasks of a create, which no RPC call
# can send: a constraint refusing them names them without the key the create gave and takes back.
TASK_CREATION = object()

# The largest estimate in hours of each size. RECOMPUTE_TASK_SIZES of the hooks states the same in SQL.
SIZE_BANDS = ((2, "xs"), (6, "s"), (12, "m"), (32, "l"), (60, "xl"), (float("inf"), "xxl"))
# The fewest similar closed tasks a coefficient is taken from, and the most, the newest.
ESTIMATE_COEFFICIENT_MIN_TASKS = 5
ESTIMATE_COEFFICIENT_MAX_TASKS = 30


def get_size(hours):
    if not hours or hours <= 0:
        return False
    # The default is the ELSE of the SQL: a NaN is under no bound here and above every one there.
    return next((size for max_hours, size in SIZE_BANDS if hours <= max_hours), SIZE_BANDS[-1][1])


def _is_create_command(command):
    # A list from the web client, with a virtual id; a tuple from Command.create.
    return isinstance(command, (list, tuple)) and command[0] == Command.CREATE


def is_task_creation(env):
    return env.context.get("project_ai_driven_task_creation") is TASK_CREATION


class ProjectTask(models.Model):
    _name = "project.task"
    # the image mixin comes below core: its write sees every task core writes
    _inherit = ["project.task", "project.task.image.mixin", "project.module.mixin"]

    is_ai_driven = fields.Boolean(related="project_id.is_ai_driven")
    develops_this_odoo = fields.Boolean(related="project_id.develops_this_odoo")
    uat_user_ids = fields.Many2many(
        "res.users",
        relation="project_task__uat_user_rel",
        column1="task_id",
        column2="user_id",
        string="UAT users",
        copy=False,
        tracking=True,
        help="The users who run the acceptance tests of the task.",
    )
    solution = fields.Html()
    priority_level = fields.Selection(
        [
            ("4", "Highest"),
            ("3", "High"),
            ("2", "Medium"),
            ("1", "Low"),
            ("0", "Lowest"),
        ],
        default="1",
    )
    task_type = fields.Selection(
        [
            ("feature", "Feature"),
            ("bug", "Bug"),
            ("improvement", "Improvement"),
            ("investigation", "Investigation"),
            ("milestone", "Milestone"),
            ("support", "Support"),
            ("technical_debt", "Technical Debt"),
        ],
        tracking=True,
        string="AI-driven Task Type",
    )
    tshirt_estimate = fields.Selection(
        [
            ("xs", "XS"),
            ("s", "S"),
            ("m", "M"),
            ("l", "L"),
            ("xl", "XL"),
            ("xxl", "XXL"),
        ],
        string="Size",
        compute="_compute_tshirt_estimate",
        store=True,
        help="Follows the estimate in hours: XS up to 2 hours, S up to 6, M up to 12, L up to 32,"
        " XL up to 60, XXL above. Empty while the task has no estimate.",
    )
    actual_hours = fields.Float(
        copy=False,
        tracking=True,
        help="Focused hours the task took to done, waits on other people not counted.",
    )
    estimate_coefficient = fields.Float(
        help="The factor the estimate multiplied the anchor price by; empty (zero) for an estimate not priced"
        " from the anchors. A new Estimate written without it empties it.",
    )
    checklist_item_ids = fields.One2many(
        "project.task.checklist.item", "task_id", string="Checklist", groups="project.group_project_user"
    )
    # the groups of the lines they count: a reader of the task outside Project would fail to read them
    completion = fields.Integer("Completion", compute="_compute_completion", groups="project.group_project_user")
    completion_xml = fields.Html(compute="_compute_completion_xml", groups="project.group_project_user")
    kanban_checklist = fields.Html(compute="_compute_kanban_checklist", groups="project.group_project_user")
    testcase_ids = fields.One2many("project.task.testcase", "task_id", groups="project.group_project_user")
    question_ids = fields.One2many(
        "project.task.question", "task_id", string="Questions", groups="project.group_project_user"
    )
    session_ids = fields.One2many(
        "project.task.session", "task_id", string="Sessions", groups="project.group_project_user"
    )
    holdout_scenario_ids = fields.One2many(
        "project.holdout.scenario",
        "task_id",
        string="Holdout Scenarios",
        context={"active_test": False},
        groups="project.group_project_user",
    )
    holdout_result_ids = fields.One2many(
        "project.holdout.result", "task_id", string="Holdout Results", groups="project.group_project_user"
    )
    testcase_completion = fields.Integer(compute="_compute_testcase_completion", groups="project.group_project_user")
    testcase_completion_xml = fields.Html(compute="_compute_testcase_completion", groups="project.group_project_user")
    kanban_testcases = fields.Html(compute="_compute_kanban_testcases", groups="project.group_project_user")
    testcase_general_comments = fields.Html()
    pull_request_ids = fields.Many2many(
        "project.pull.request",
        "project_pull_request_task_rel",
        "task_id",
        "pull_request_id",
        string="Pull Requests",
        copy=False,
    )
    pr_uri = fields.Char(
        string="First Pull Request",
        compute="_compute_pr_uri",
        inverse="_inverse_pr_uri",
        store=True,
        readonly=False,
        copy=False,
        tracking=True,
        help="The link of the pull request created first. Writing a link adds that pull request to the task.",
    )
    pr_legacy = fields.Char(string="PR (old value)", readonly=True, copy=False)
    pr_required_states = fields.Many2many(related="project_id.pr_required_states")
    is_estimate_required = fields.Boolean(
        compute="_compute_is_estimate_required",
        compute_sudo=True,
        help="The task sits in a stage its AI-driven project lists in Stages Requiring a Type and an Estimate.",
    )
    is_actual_hours_required = fields.Boolean(
        compute="_compute_is_actual_hours_required",
        compute_sudo=True,
        help="The task sits in a stage its AI-driven project lists in Stages Requiring Actual Hours.",
    )
    resolution = fields.Selection(
        [
            ("code", "Code"),
            ("data", "Data"),
            ("configuration", "Configuration"),
            ("no_change", "No change"),
        ],
        copy=False,
        tracking=True,
    )
    note_count = fields.Integer("Notes", compute="_compute_note_count")
    # No field domain: it would filter the reads too, and a module uninstalled later stays on the task.
    module_ids = fields.Many2many(
        "ir.module.module",
        "project_task_ir_module_module_rel",
        "task_id",
        "module_id",
        string="Modules",
        copy=False,
        groups="project.group_project_user",
        help="The installed modules the task touches. Only an installed module can be added.",
    )
    module_names = fields.Char(
        compute="_compute_module_names",
        compute_sudo=True,
        groups="project.group_project_user",
        help="The technical names of the modules, sorted, separated by commas.",
    )

    @api.depends("allocated_hours")
    def _compute_tshirt_estimate(self):
        for record in self:
            record.tshirt_estimate = get_size(record.allocated_hours)

    @api.depends("checklist_item_ids.state", "checklist_item_ids.user_id")
    @api.depends_context("uid")
    def _compute_completion(self):
        for record in self:
            record.completion = record.task_completion()

    @api.depends("checklist_item_ids.state", "checklist_item_ids.user_id")
    @api.depends_context("uid")
    def _compute_completion_xml(self):
        for record in self:
            active_items = record.checklist_item_ids.filtered(
                lambda x: x.user_id.id == record.env.user.id and x.state != "cancelled"
            )
            if not active_items:
                record.completion_xml = """
                    <div class="task_progress">
                    </div>
                    """
                continue

            completion = record.task_completion()
            record.completion_xml = f"""
            <div class="task_progress">
                <div class="progress_info">
                    Your Checklist:
                </div>
                <div> {round(completion, 2)}% Done</div>
            </div>
            """

    @api.depends("checklist_item_ids.state", "checklist_item_ids.user_id")
    @api.depends_context("uid")
    def _compute_kanban_checklist(self):
        for record in self:
            result_string_td = ""
            result_string_wt = ""
            if record.checklist_item_ids:
                task_todo_ids = record.checklist_item_ids.filtered(
                    lambda x: x.state == "todo" and x.user_id.id == record.env.user.id
                )
                task_waiting_ids = record.checklist_item_ids.filtered(
                    lambda x: x.state == "waiting" and x.user_id.id == record.env.user.id
                )
                if task_todo_ids:
                    tmp_string_td = escape(f": {len(task_todo_ids)}")
                    result_string_td += f"<li><b>TODO{tmp_string_td}</b></li>"
                if task_waiting_ids:
                    tmp_string_wt = escape(f": {len(task_waiting_ids)}")
                    result_string_wt += f"<li><b>Waiting{tmp_string_wt}</b></li>"
            record.kanban_checklist = (
                '<div class="kanban_subtasks"><ul>' + result_string_td + result_string_wt + "</ul></div>"
            )

    @api.depends("testcase_ids.state")
    def _compute_testcase_completion(self):
        for record in self:
            applicable_cases = record.testcase_ids.filtered(lambda case: case.state not in UNCOUNTED_TESTCASE_STATES)
            if not applicable_cases:
                completion = 100
                record.testcase_completion_xml = """
                    <div class="task_progress">
                    </div>
                    """
            else:
                passed_cases = applicable_cases.filtered(lambda case: case.state == "passed")
                completion = (len(passed_cases) / len(applicable_cases)) * 100
                record.testcase_completion_xml = f"""
                <div class="task_progress">
                    <div class="progress_info">
                        Test cases:
                    </div>
                    <div> {round(completion, 2)}% Done</div>
                </div>
                """
            record.testcase_completion = completion

    @api.depends("testcase_ids.state")
    def _compute_kanban_testcases(self):
        for record in self:
            state_counts = Counter(record.testcase_ids.mapped("state"))
            state_lines = "".join(
                "<li><b>%s</b></li>" % escape("%s: %d" % (TESTCASE_STATES[state], state_counts[state]))
                for state in KANBAN_TESTCASE_STATES
                if state_counts[state]
            )
            record.kanban_testcases = '<div class="kanban_subtasks"><ul>' + state_lines + "</ul></div>"

    @api.depends("pull_request_ids.url")
    def _compute_pr_uri(self):
        for record in self:
            # _origin: in a form the pull requests are new records, whose ids do not sort
            record.pr_uri = record.pull_request_ids._origin.sorted("id")[:1].url

    def _inverse_pr_uri(self):
        links_per_url = {}
        tasks_per_url = defaultdict(self.browse)
        for record in self.filtered("pr_uri"):
            link = parse_single_pull_request_link(record.pr_uri)
            if not link:
                raise ValidationError(
                    _(
                        '"%s" is not a pull request link. A task closed without a pull request'
                        " takes the Resolution Data, Configuration or No change instead."
                    )
                    % record.pr_uri
                )
            links_per_url.setdefault(link.url, link)
            tasks_per_url[link.url] |= record
        for url, tasks in tasks_per_url.items():
            pull_request = self.env["project.pull.request"]._find_or_create(links_per_url[url])
            tasks_without_pull_request = tasks.filtered(lambda task: pull_request not in task.pull_request_ids)
            if tasks_without_pull_request:
                tasks_without_pull_request.write({"pull_request_ids": [Command.link(pull_request.id)]})
        # The value written names a pull request to add; the field goes on reading the first one.
        with self.env.protecting([self._fields["pr_uri"]], self):
            self._compute_pr_uri()

    @api.depends("stage_id", "project_id.is_ai_driven", "project_id.estimate_required_states")
    def _compute_is_estimate_required(self):
        required_tasks = self._filter_estimate_rule_tasks()
        for record in self:
            record.is_estimate_required = record in required_tasks

    @api.depends("stage_id", "project_id.is_ai_driven", "project_id.actual_hours_required_states")
    def _compute_is_actual_hours_required(self):
        required_tasks = self._filter_actual_hours_rule_tasks()
        for record in self:
            record.is_actual_hours_required = record in required_tasks

    # message_ids clears only the count cached within a transaction: an open form shows a new note on reload
    @api.depends("message_ids")
    def _compute_note_count(self):
        note_domain = expression.AND([self.env["mail.message"]._get_task_note_domain(), [("task_id", "in", self.ids)]])
        # sudo: core groups messages for administrators alone, and these are notes of the tasks read
        note_groups = self.env["mail.message"].sudo()._read_group(note_domain, ["res_id"], ["__count"])
        note_counts = dict(note_groups)
        for record in self:
            record.note_count = note_counts.get(record.id, 0)

    @api.constrains("allocated_hours")
    def _check_estimate_is_a_number(self):
        """A NaN passes no comparison of the rules, and the JSON the web client
        receives would carry a NaN or an infinity bare, which is not JSON.
        """
        tasks = self.filtered(lambda record: not math.isfinite(record.allocated_hours))
        if tasks:
            name_field = "name" if is_task_creation(self.env) else "display_name"
            raise ValidationError(
                _("The Estimate is a finite number of hours: NaN and infinity are refused.\nTasks: %s")
                % ", ".join(tasks.mapped(name_field))
            )

    @api.constrains("actual_hours")
    def _check_actual_hours_is_a_number(self):
        tasks = self.filtered(lambda record: not (math.isfinite(record.actual_hours) and record.actual_hours >= 0))
        if tasks:
            name_field = "name" if is_task_creation(self.env) else "display_name"
            raise ValidationError(
                _(
                    "Actual Hours are a finite number of hours, zero or more: a negative value, NaN and"
                    " infinity are refused.\nTasks: %s"
                )
                % ", ".join(tasks.mapped(name_field))
            )

    @api.constrains("estimate_coefficient")
    def _check_estimate_coefficient_is_a_number(self):
        """Zero is the empty coefficient; a NaN or an infinity would end in the median of get_estimate_coefficient."""
        tasks = self.filtered(
            lambda record: not (math.isfinite(record.estimate_coefficient) and record.estimate_coefficient >= 0)
        )
        if tasks:
            name_field = "name" if is_task_creation(self.env) else "display_name"
            raise ValidationError(
                _(
                    "The Estimate Coefficient is a finite number, zero or more (zero leaves it empty): a"
                    " negative value, NaN and infinity are refused.\nTasks: %s"
                )
                % ", ".join(tasks.mapped(name_field))
            )

    @api.model_create_multi
    def create(self, vals_list):
        vals_list, new_items_per_task = self._split_checklist_item_creations(vals_list)
        creating_self = self.with_context(project_ai_driven_task_creation=TASK_CREATION)
        # the marker off: a later write of the tasks names them with their key
        tasks = super(ProjectTask, creating_self).create(vals_list).with_context(project_ai_driven_task_creation=None)
        # Sudo: an empty module_ids in vals leaves nothing cached, and a read checks the field's groups.
        tasks._check_modules_installed(tasks.sudo().module_ids)
        if not is_next_occurrence_creation(self.env):
            # A refusal undoes the create and the key it gave: name the tasks by their name.
            tasks._apply_closing_rule(name_field="name")
            tasks._apply_estimate_rule(name_field="name")
            tasks._apply_actual_hours_rule(name_field="name")
        # The caller's env: core returns a portal user's tasks in sudo, past the item's access rights.
        tasks.with_env(self.env)._create_checklist_items(new_items_per_task)
        return tasks

    def write(self, vals):
        vals = self._without_size(vals)
        former_projects_and_stages = self._get_former_projects_and_stages(vals)
        former_modules = self._get_former_modules(vals)
        reestimated_tasks = self._filter_reestimated_by(vals)
        result = super().write(vals)
        self._check_modules_installed(self._get_added_modules(former_modules))
        if reestimated_tasks:
            # the coefficient alone: this write reruns neither the clearing nor a stage rule
            reestimated_tasks.write({"estimate_coefficient": 0})
        moved_tasks = self._filter_moved_from(former_projects_and_stages)
        moved_tasks._apply_closing_rule()
        moved_tasks._apply_estimate_rule()
        moved_tasks._apply_actual_hours_rule()
        return result

    # at_uninstall: a client can send the uninstall flag in its context; a real uninstall runs as superuser,
    # which the check lets through
    @api.ondelete(at_uninstall=True)
    def _unlink_except_undeletable_holdout_results(self):
        """A task's scenarios go with it, and with them their results on other tasks."""
        if self.env.su:
            return
        # every scenario the database deletes with the tasks, whatever the caller's reads left in the cache
        scenarios = (
            self.env["project.holdout.scenario"]
            .sudo()
            .with_context(active_test=False)
            .search([("task_id", "in", self.ids)])
        )
        blocking = scenarios.with_env(self.env)._filter_undeletable_results()
        if blocking:
            raise AccessError(
                _(
                    "Tasks whose holdout scenarios have results on tasks you cannot change cannot be deleted:"
                    " archive them instead. Tasks: %s"
                )
                % ", ".join(blocking.task_id.mapped("display_name"))
            )

    def copy_data(self, default=None):
        """Each copy keeps the closing values of its stage (_with_closing_values): Odoo 18 builds the
        sub-tasks of a copy from their copy_data alone. The next occurrence of a recurring task is new
        work and takes none."""
        vals_list = super().copy_data(default=default)
        if is_next_occurrence_creation(self.env):
            return vals_list
        return [task._with_closing_values(vals) for task, vals in zip(self, vals_list)]

    def copy(self, default=None):
        copies = super().copy(default=default)
        if is_next_occurrence_creation(self.env):
            # The values of the next occurrence give its lines, from zero. Odoo 18 copies a task with
            # mail_auto_subscribe_no_notify, which holds back the posts of its items: the occurrence, a
            # new task to their assignees, posts them. Core copies its sub-tasks one by one, each here.
            copies.checklist_item_ids.with_context(mail_auto_subscribe_no_notify=False)._notify_checklist_item_change()
        else:
            for source, task in zip(self, copies):
                source._copy_lines_to(task, default or {})
        return copies

    def _copy_lines_to(self, task, default):
        """Copy the lines of this task to its copy task, and those of its active sub-tasks to theirs,
        which Odoo 18 creates with the copy, in the order of child_ids."""
        self.ensure_one()
        for item in self.checklist_item_ids:
            item.copy({"task_id": task.id, "state": item.state})
        for testcase in self.testcase_ids:
            testcase._copy_to_task(task)
        for question in self.question_ids:
            question.copy({"task_id": task.id, "state": question.state})
        if not default.get("child_ids"):
            for subtask, subtask_copy in zip(self.child_ids.filtered("active"), task.child_ids.sorted("id")):
                subtask._copy_lines_to(subtask_copy, {})

    @api.model
    def _create(self, data_list):
        tasks = super()._create(data_list)
        self.env["project.task.stage.log"]._log_created_tasks(tasks)
        return tasks

    def _write_multi(self, vals_list):
        """Every update of the stage column comes through here, with the values
        of each task: from a write as from a recomputation, and no context or
        sudo goes around it.

        The user logged is the one this update leaves on the task as write_uid:
        the last one who wrote it, when that changes, else the user of the
        environment that flushes, which is all a recomputation has.
        """
        moved_tasks = defaultdict(self.browse)
        for task, vals in zip(self, vals_list):
            if "stage_id" in vals:
                moved_tasks[vals["stage_id"], vals.get("write_uid") or self.env.uid] |= task
        for (stage_id, user_id), tasks in moved_tasks.items():
            self.env["project.task.stage.log"]._log_moved_tasks(tasks, stage_id, user_id)
        return super()._write_multi(vals_list)

    def action_open_notes(self):
        self.ensure_one()
        action = self.env["ir.actions.act_window"]._for_xml_id("project_ai_driven.mail_message_action_task_note")
        action["domain"] = expression.AND(
            [self.env["mail.message"]._get_task_note_domain(), [("task_id", "=", self.id)]]
        )
        return action

    @api.model
    def _split_checklist_item_creations(self, vals_list):
        """Return vals_list without the checklist items it creates, and per task
        the vals of those items, for _create_checklist_items. An item posts on
        its task: inside the task's create that post comes before the task's
        followers are subscribed, so they miss it, and subscribing the creator
        after it breaks the unique constraint of the followers.
        """
        task_vals_list = []
        new_items_per_task = []
        for vals in vals_list:
            commands = vals.get("checklist_item_ids") or []
            new_items_vals = [command[2] for command in commands if _is_create_command(command)]
            if new_items_vals:
                vals = dict(vals)
                other_commands = [command for command in commands if not _is_create_command(command)]
                if other_commands:
                    vals["checklist_item_ids"] = other_commands
                else:
                    del vals["checklist_item_ids"]
            task_vals_list.append(vals)
            new_items_per_task.append(new_items_vals)
        return task_vals_list, new_items_per_task

    def _create_checklist_items(self, new_items_per_task):
        """Create the items of each task of self, in order, as a task saved first
        and given its items right after gets them.
        """
        item_vals_list = [
            {**item_vals, "task_id": task.id}
            for task, new_items_vals in zip(self, new_items_per_task)
            for item_vals in new_items_vals
        ]
        if item_vals_list:
            # Without the default_* keys of the context: they are the task's, as for any inline line.
            self.env["project.task.checklist.item"].with_context(clean_context(self.env.context)).create(item_vals_list)

    def _with_closing_values(self, default):
        """Return default for a copy that keeps the stage of its source, as
        every copy does in Odoo 18 unless default gives another stage: in a
        stage of the closing rule it also takes the Resolution and the pull
        requests that let the source in, and in a stage of the actual hours
        rule its Actual Hours, unless default sets them. Without them those
        rules refuse the copy; in any other stage it takes none of them.
        """
        default = dict(default or {})
        if default.get("stage_id", self.stage_id.id) != self.stage_id.id:
            return default
        # Sudo: the rules read the project as the closing rule does.
        project = self.sudo().project_id
        if self.stage_id in project.pr_required_states:
            default.setdefault("resolution", self.resolution)
            default.setdefault("pull_request_ids", [Command.set(self.pull_request_ids.ids)])
        if self.stage_id in project.actual_hours_required_states:
            default.setdefault("actual_hours", self.actual_hours)
        return default

    @api.model
    def _without_size(self, vals):
        """Return the vals of a write without a size: callers from before the
        size was computed still send one, and a value written to the stored
        field would stand in place of the size of the hours. A portal user's
        write keeps it, for core to refuse as any field outside the portal's
        writable fields.

        A create needs no such care: it computes a read-only field whatever
        value was sent, or came as a default of the context.
        """
        if "tshirt_estimate" not in vals or self._is_refused_to_portal("tshirt_estimate"):
            return vals
        return {field_name: value for field_name, value in vals.items() if field_name != "tshirt_estimate"}

    @api.model
    def _is_refused_to_portal(self, field_name):
        """Whether core refuses the user a write of field_name: the condition of the
        portal check of core's write, which allows the fields of SELF_WRITABLE_FIELDS.
        """
        return (
            not self.env.su
            and field_name not in self.SELF_WRITABLE_FIELDS
            and self.env.user.has_group("base.group_portal")
        )

    def _get_former_projects_and_stages(self, vals):
        """Return {task id: (project, stage)} for the tasks vals may move to
        another project or stage: a project change recomputes the stage. In
        Odoo 18 project_id alone moves a task, a sub-task included, which core
        then shows in that project. The sub-tasks that follow their parent
        there, which core recomputes (_compute_project_id), stay out, as ADR
        0002 leaves them; so does a new parent_id, and a project and a stage
        that only follow it, sent along by a client other than the form (which
        sends the parent alone).
        """
        if not vals.keys() & {"stage_id", "project_id"}:
            return {}
        return {
            record.id: (record.project_id, record.stage_id) for record in self if not record._follows_new_parent(vals)
        }

    def _follows_new_parent(self, vals):
        """Whether vals give this task a parent, its project, and no stage but
        the one core gives the task there: the values core computes from a new
        parent for a sub-task that does not show in a project of its own.
        """
        self.ensure_one()
        if not vals.get("parent_id") or "project_id" not in vals or self.display_in_project:
            return False
        parent_project = self.browse(vals["parent_id"]).sudo().project_id
        if (vals["project_id"] or False) != parent_project.id:
            return False
        stage = self.sudo().stage_id
        if parent_project not in stage.project_ids:
            # as core's _compute_stage_id finds it once the task is in the parent's project
            stage = (
                self.browse().sudo().stage_find(parent_project.id, [("fold", "=", False)])
                if parent_project
                else stage.browse()
            )
        return "stage_id" not in vals or (vals["stage_id"] or False) == stage.id

    def _filter_moved_from(self, former_projects_and_stages):
        """Return the tasks whose project or stage changed. A task enters a
        stage also when it keeps it in another project: core keeps the stage
        when the new project has it too.
        """
        return self.filtered(
            lambda record: record.id in former_projects_and_stages
            and (record.project_id, record.stage_id) != former_projects_and_stages[record.id]
        )

    def _filter_reestimated_by(self, vals):
        """Return the tasks whose Estimate vals changes without setting their
        Estimate Coefficient, which priced the former Estimate. The new Estimate
        is compared by equality with the stored one, as the field stores it. A
        portal user's write of the Estimate is left to core to refuse.
        """
        if (
            "allocated_hours" not in vals
            or "estimate_coefficient" in vals
            or self._is_refused_to_portal("allocated_hours")
        ):
            return self.browse()
        planned_hours_field = self._fields["allocated_hours"]
        return self.filtered(
            lambda record: record.allocated_hours
            != planned_hours_field.convert_to_cache(vals["allocated_hours"], record)
        )

    def _get_not_installed_modules_message(self):
        return _("Only an installed module can be added to a task. Not installed: %s")

    def _apply_closing_rule(self, name_field="display_name"):
        """Run on tasks that just entered a stage. Sudo: a user can write a
        task of a project they cannot read.
        """
        tasks = self.sudo()._filter_closing_rule_tasks()
        tasks._check_resolution_chosen(name_field)
        tasks._check_code_has_pull_request(name_field)
        tasks._set_resolution_of_pull_request()

    def _filter_closing_rule_tasks(self):
        return self.filtered(
            lambda record: record.project_id.is_ai_driven and record.stage_id in record.project_id.pr_required_states
        )

    def _check_resolution_chosen(self, name_field="display_name"):
        unresolved_tasks = self.filtered(lambda record: not record.resolution and not record.pull_request_ids)
        if unresolved_tasks:
            raise ValidationError(
                _(
                    "Choose a Resolution: a task enters this stage only with one. Code needs a pull"
                    " request on the task; Data, Configuration and No change do not.\nTasks: %s"
                )
                % ", ".join(unresolved_tasks.mapped(name_field))
            )

    def _check_code_has_pull_request(self, name_field="display_name"):
        code_tasks = self.filtered(lambda record: record.resolution == "code" and not record.pull_request_ids)
        if code_tasks:
            raise ValidationError(
                _(
                    "Add a pull request: a task with the Resolution Code enters this stage only with"
                    " one. A task closed without a pull request takes Data, Configuration or No"
                    " change.\nTasks: %s"
                )
                % ", ".join(code_tasks.mapped(name_field))
            )

    def _set_resolution_of_pull_request(self):
        self.filtered(lambda record: not record.resolution and record.pull_request_ids).resolution = "code"

    def _apply_estimate_rule(self, name_field="display_name"):
        """Run on tasks that just entered a stage. Sudo: a user can write a
        task of a project they cannot read.
        """
        self.sudo()._filter_estimate_rule_tasks()._check_type_and_estimate(name_field)

    def _filter_estimate_rule_tasks(self):
        return self.filtered(
            lambda record: record.project_id.is_ai_driven
            and record.stage_id in record.project_id.estimate_required_states
        )

    def _check_type_and_estimate(self, name_field="display_name"):
        refusals = [
            "%s\n%s" % (requirement, self.env._("Tasks: %s") % ", ".join(tasks.mapped(name_field)))
            for requirement, tasks in self._get_missing_type_and_estimate()
            if tasks
        ]
        if refusals:
            raise ValidationError("\n\n".join(refusals))

    def _get_missing_type_and_estimate(self):
        """Return [(what a task needs to enter the stage, the tasks without it)]."""
        return [
            (
                _("Choose a Task Type: a task enters this stage only with one."),
                self.filtered(lambda record: not record.task_type),
            ),
            (
                _("Enter an Estimate above zero hours: a task enters this stage only with one."),
                # not above zero: a NaN is neither above nor below it
                self.filtered(lambda record: not record.allocated_hours > 0),
            ),
        ]

    def _apply_actual_hours_rule(self, name_field="display_name"):
        """Run on tasks that just entered a stage. Sudo: a user can write a
        task of a project they cannot read.
        """
        self.sudo()._filter_actual_hours_rule_tasks()._check_actual_hours(name_field)

    def _filter_actual_hours_rule_tasks(self):
        return self.filtered(
            lambda record: record.project_id.is_ai_driven
            and record.stage_id in record.project_id.actual_hours_required_states
        )

    def _check_actual_hours(self, name_field="display_name"):
        # not above zero: a NaN stored by SQL is neither above nor below it
        tasks = self.filtered(lambda record: not record.actual_hours > 0)
        if tasks:
            raise ValidationError(
                _("Enter Actual Hours above zero: a task enters this stage only with them.\nTasks: %s")
                % ", ".join(tasks.mapped(name_field))
            )

    @api.model
    def get_estimate_coefficient(self, tag_ids, task_type, user_ids):
        """Return the coefficient an estimate of a task with these tag ids and
        task type, done by these user ids, applies to its anchor price: the
        median, over their newest closed tasks with Actual Hours, an Estimate
        and an Estimate Coefficient, of the actual hours over the anchor price
        each estimate came from (the Estimate divided by its Estimate
        Coefficient). A task without a coefficient was not priced from the
        anchors, and one closed as No change did not do the work priced: neither
        counts.

        The tasks come from the first level with enough of them: 1 every tag
        and the type, 2 a tag and the type, 3 the type, 4 any. Without enough
        at any level the coefficient is 1.0 and the level False.

        Runs as the caller, record rules applied: a task they cannot read is
        not counted, and an internal user who reads none gets 1.0. A portal
        user is refused, as core refuses them a search on fields they cannot
        read.

        Returns {"coefficient", "count", "level", "task_keys"}: the number of
        the tasks used, and their keys (else names), newest first.
        """
        # SQL can store NaN and infinity past the constraints; PostgreSQL sorts NaN above
        # Infinity, so the < inf terms leave both out before they take a slot of the limit
        base_domain = [
            # explicit: a caller's active_test=False would count archived tasks
            ("active", "=", True),
            ("state", "in", list(CLOSED_STATES)),
            ("user_ids", "in", user_ids),
            ("actual_hours", ">", 0),
            ("actual_hours", "<", math.inf),
            ("allocated_hours", ">", 0),
            ("allocated_hours", "<", math.inf),
            ("estimate_coefficient", ">", 0),
            ("estimate_coefficient", "<", math.inf),
            # != keeps the tasks without a Resolution: the ORM adds OR resolution IS NULL
            ("resolution", "!=", "no_change"),
        ]
        tasks = self.browse()
        for level, level_domain in self._get_estimate_coefficient_levels(tag_ids, task_type):
            tasks = self.search(
                base_domain + level_domain,
                order="date_last_stage_update desc, id desc",
                limit=ESTIMATE_COEFFICIENT_MAX_TASKS,
            )
            if len(tasks) >= ESTIMATE_COEFFICIENT_MIN_TASKS:
                task_coefficients = [
                    task.actual_hours * task.estimate_coefficient / task.allocated_hours for task in tasks
                ]
                return tasks._get_estimate_coefficient_values(statistics.median(task_coefficients), level)
        return tasks._get_estimate_coefficient_values(1.0, False)

    @api.model
    def _get_estimate_coefficient_levels(self, tag_ids, task_type):
        """Return [(level, domain)], the narrowest first."""
        levels = []
        if tag_ids and task_type:
            every_tag_domain = [("tag_ids", "in", [tag_id]) for tag_id in tag_ids]
            levels.append((1, every_tag_domain + [("task_type", "=", task_type)]))
            levels.append((2, [("tag_ids", "in", tag_ids), ("task_type", "=", task_type)]))
        if task_type:
            levels.append((3, [("task_type", "=", task_type)]))
        levels.append((4, []))
        return levels

    def _get_estimate_coefficient_values(self, coefficient, level):
        return {
            "coefficient": coefficient,
            "count": len(self),
            "level": level,
            "task_keys": [task.key or task.display_name for task in self],
        }

    def _get_image_task(self):
        return self

    @api.model
    def _get_image_task_fname(self):
        return None

    def _move_inline_images_to_attachments(self, dry_run=False, store=True):
        """Move the inline images of these tasks and of their lines to
        attachments of the tasks, as a save does: for texts saved before.

        Returns {"records": the tasks and lines changed, "images": the
        attachments created, "bytes": their size before core resizes them,
        "texts": {record: {field name: new text}}}. An image core cannot read
        stays inline and counts nowhere. dry_run changes nothing and counts as
        a run would. store=False creates the attachments and leaves the texts
        to the caller, to store without changing write_date and write_uid.
        """
        mover = ImageMover(self.env, dry_run=dry_run)
        new_texts = {}
        for records in (self, self.question_ids, self.testcase_ids):
            new_texts.update(records._get_moved_image_texts(mover, records._get_image_fields()))
        if store and not dry_run:
            self._store_texts(new_texts)
        return {
            "records": len(new_texts),
            "images": mover.image_count,
            "bytes": mover.byte_count,
            "texts": {} if dry_run else new_texts,
        }

    def task_completion(self):
        user_task_ids = self.checklist_item_ids.filtered(
            lambda x: x.user_id.id == self.env.user.id and x.state != "cancelled"
        )
        if not user_task_ids:
            return 100
        user_done_task_ids = user_task_ids.filtered(lambda x: x.state == "done")
        return (len(user_done_task_ids) / len(user_task_ids)) * 100
