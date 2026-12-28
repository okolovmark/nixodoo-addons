import logging
from collections import deque
from graphlib import CycleError, TopologicalSorter

from markupsafe import Markup

from odoo import Command, _, api, fields, models
from odoo.tools.misc import format_datetime

from ..work_time import WorkTimes

_logger = logging.getLogger(__name__)

DATE_FIELDS = ("planned_date_start", "planned_date_end")
# A change of one of them brings other tasks along: sub-tasks into a project, former parents.
FAMILY_FIELDS = {"active", "child_ids", "parent_id", "project_id"}
# A change of one of them moves the task or the tasks that depend on it.
SCHEDULE_FIELDS = {
    *DATE_FIELDS,
    "active",
    "child_ids",
    "depend_on_ids",
    "dependent_ids",
    "is_manually_scheduled",
    "parent_id",
    "planned_not_before",
    "project_id",
    "stage_id",
    "state",
    "user_ids",
}


class TaskSchedule:
    """Where the tasks that depend on changed tasks go: worked out on dates of its own, so that it can
    be counted before it is applied. Works on tasks in sudo: a task moves whoever changed the one
    before it.

    :param tasks: the changed tasks, placed themselves too
    :param assumed_projects: projects taken for auto-scheduled, their tasks held at their present start
    """

    def __init__(self, tasks, assumed_projects=None):
        self.tasks = tasks.sudo().with_context(active_test=True)
        self.assumed_projects = assumed_projects or tasks.env["project.project"]
        self.dates = {}
        self.causes = {}
        self.predecessors = {}
        self.leaves = {}
        self.rolled_up_dates = {}
        self.lags = None
        self.work_times = WorkTimes()

    def place(self):
        """Work out the new dates: {task: (start, end)} of the tasks that move, each after the ones
        it depends on."""
        placed_tasks = {leaf for task in self.tasks for leaf in self._get_leaves(task)}
        changed_tasks = self._with_ancestors(self.tasks)
        for task in self._get_order():
            is_waiting = any(predecessor in changed_tasks for predecessor, _lag in self._get_predecessors(task))
            if (is_waiting or task in placed_tasks) and self._place_task(task):
                changed_tasks |= self._with_ancestors(task)
                for parent in self._with_ancestors(task):
                    self.rolled_up_dates.pop(parent, None)
        return {task: dates for task, dates in self.dates.items() if dates != self._get_stored_dates(task)}

    def apply(self):
        moves = self.place()
        for task, dates in moves.items():
            former_dates = self._get_stored_dates(task)
            task.with_context(is_schedule_nested=True).write(
                {field_name: date for field_name, date in zip(DATE_FIELDS, dates) if date}
            )
            task._log_auto_schedule_move(former_dates, self.causes[task])
        return moves

    def _get_order(self):
        """The tasks that may move, each after those it depends on. Tasks that wait for each other
        through their parents, which core's check of dependencies does not see, stay where they are."""
        graph = {}
        queue = deque(leaf for task in self.tasks for leaf in self._get_leaves(task))
        for task in self.tasks:
            queue += self._get_dependent_leaves(task)
        while queue:
            task = queue.popleft()
            if task in graph or not self._is_movable(task):
                continue
            graph[task] = {
                leaf
                for predecessor, _lag in self._get_predecessors(task)
                for leaf in self._get_leaves(predecessor)
                if leaf != task
            }
            queue += self._get_dependent_leaves(task)
        while True:
            try:
                return [task for task in TopologicalSorter(graph).static_order() if task in graph]
            except CycleError as error:
                cycle = set(error.args[1])
                _logger.info("Auto-scheduling leaves tasks that wait for each other: %s", cycle)
                graph = {task: waited - cycle for task, waited in graph.items() if task not in cycle}

    def _place_task(self, task):
        """Set the dates of task by its predecessors, and tell whether they changed."""
        finishes = [
            (finish, lag, predecessor)
            for predecessor, lag in self._get_predecessors(task)
            if (finish := self._get_finish(predecessor))
        ]
        work_time = self.work_times.get(task)
        start, end = self._get_dates(task)
        not_before = (start or end) if task.project_id in self.assumed_projects else task.planned_not_before
        # held by nothing any more, a task goes back to the start chosen by hand
        candidates = [(not_before, None)] if not_before else []
        candidates += [(work_time.get_start_after(finish, lag), predecessor) for finish, lag, predecessor in finishes]
        if not candidates:
            return False
        earliest, cause = max(candidates, key=lambda candidate: candidate[0])
        if earliest == (start or end):
            return False
        if start and end:
            hours = task.planned_work_hours or work_time.get_hours_between(start, end)
            self.dates[task] = (earliest, work_time.add_hours(earliest, hours) if hours else earliest + (end - start))
        else:
            self.dates[task] = (earliest, end) if start else (start, earliest)
        self.causes[task] = cause
        return True

    def _is_movable(self, task):
        return (
            task.active
            and self._is_in_mode(task)
            and not task.is_manually_scheduled
            and not task.is_closed
            and not task.has_template_ancestor
            and not self._get_subtasks(task)
            and any(self._get_stored_dates(task))
            and not task.stage_id.is_in_progress
            and not task.effective_hours
        )

    def _is_in_mode(self, task):
        project = task.project_id
        return project in self.assumed_projects or (project.is_auto_scheduled and project.allow_task_dependencies)

    def _get_predecessors(self, task):
        """The tasks that task waits for, each with its lag: its own, and those of the parents above it
        while they are scheduled automatically. A task never waits for its own parents or sub-tasks."""
        if task in self.predecessors:
            return self.predecessors[task]
        family = self._with_ancestors(task) | self._with_descendants(task)
        predecessors = self.predecessors[task] = []
        waiting_task = task
        while waiting_task and self._is_in_mode(waiting_task) and not waiting_task.is_manually_scheduled:
            predecessors += [
                (predecessor, self._get_lag(waiting_task, predecessor))
                for predecessor in waiting_task.depend_on_ids
                if predecessor not in family
            ]
            waiting_task = waiting_task.parent_id
        return predecessors

    def _get_lag(self, task, predecessor):
        if self.lags is None:
            # few dependencies have a lag: read once, not task by task
            lags = self.tasks.env["project.task.dependency.lag"].search([])
            self.lags = {(lag.task_id.id, lag.depends_on_id.id): lag.lag_days for lag in lags}
        return self.lags.get((task.id, predecessor.id), 0)

    def _get_dependent_leaves(self, task):
        dependents = self._with_ancestors(task).dependent_ids
        return [leaf for dependent in dependents for leaf in self._get_leaves(dependent)]

    def _get_finish(self, task):
        return task._get_schedule_finish(self._get_dates(task)[1])

    def _get_dates(self, task):
        if task in self.dates:
            return self.dates[task]
        subtasks = self._get_subtasks(task)
        if not subtasks:
            return self._get_stored_dates(task)
        if task not in self.rolled_up_dates:
            # the roll-up the ORM makes of the sub-tasks once they are written
            dates = [date for subtask in subtasks for date in self._get_dates(subtask) if date]
            self.rolled_up_dates[task] = (min(dates), max(dates)) if dates else (False, False)
        return self.rolled_up_dates[task]

    def _get_stored_dates(self, task):
        return (task.planned_date_start, task.planned_date_end)

    def _get_subtasks(self, task):
        return task.child_ids.filtered("active")

    def _get_leaves(self, task):
        if task not in self.leaves:
            subtasks = self._get_subtasks(task)
            self.leaves[task] = (
                [leaf for subtask in subtasks for leaf in self._get_leaves(subtask)] if subtasks else [task]
            )
        return self.leaves[task]

    def _with_ancestors(self, tasks):
        found_tasks = tasks
        while parents := found_tasks.parent_id - found_tasks:
            found_tasks |= parents
        return found_tasks

    def _with_descendants(self, tasks):
        found_tasks = tasks
        while subtasks := found_tasks.child_ids - found_tasks:
            found_tasks |= subtasks
        return found_tasks


class ProjectTask(models.Model):
    _inherit = "project.task"

    is_manually_scheduled = fields.Boolean(
        string="Schedule Manually",
        help="The task keeps its planned dates when the tasks it depends on move.",
    )
    planned_not_before = fields.Datetime(
        string="Not Earlier Than",
        help="The start chosen by hand: auto-scheduling moves the task later, never before it. Clear it to"
        " let the task follow the ones it depends on.",
    )
    planned_work_hours = fields.Float(
        copy=False,
        help="The working hours between the planned dates chosen by hand. A move keeps them, also when a"
        " leave has been added since.",
    )
    closed_on = fields.Datetime(
        readonly=True,
        copy=False,
        help="When the task was set Done or Cancelled: the tasks that depend on it wait for this moment.",
    )
    is_project_auto_scheduled = fields.Boolean(related="project_id.is_auto_scheduled")

    @api.model_create_multi
    def create(self, vals_list):
        if self.env.context.get("is_schedule_nested"):
            return super().create(vals_list)
        former_values = self._get_linked_subtasks(vals_list)._get_schedule_values()
        tasks = super(ProjectTask, self.with_context(is_schedule_nested=True)).create(vals_list).with_env(self.env)
        is_copied = self.env.context.get("is_schedule_copied")
        for task, vals in zip(tasks, vals_list):
            # a copy brings the choice of its original, an empty one too
            is_start_kept = vals.get("planned_not_before") or is_copied
            task._with_subtasks()._keep_schedule_changes(former_values, is_start_kept)
        if not is_copied:
            tasks._auto_schedule()
        return tasks

    def copy(self, default=None):
        default = dict(default or {})
        if default.keys() & DATE_FIELDS:
            # planned anew: the start chosen for the original is none of the copy
            default.setdefault("planned_not_before", False)
            context = {}
        else:
            context = {"is_schedule_copied": True}
        tasks = super(ProjectTask, self.with_context(**context)).copy(default).with_env(self.env)
        tasks._auto_schedule()
        return tasks

    def write(self, vals):
        """Core writes the state of tasks within a write of their stage or project, and creates sub-tasks:
        the dates chosen are kept, and tasks moved, once, when all of it is written."""
        if self.env.context.get("is_schedule_nested") or not SCHEDULE_FIELDS & vals.keys():
            return super().write(vals)
        is_family_changed = bool(FAMILY_FIELDS & vals.keys())
        family = self._with_subtasks() if is_family_changed else self.sudo()
        former_values = (family | self._get_linked_subtasks([vals]))._get_schedule_values()
        # the tasks this write may let go of: they follow what is left to them
        former_relatives = self.sudo().browse()
        for field_name in ("parent_id", "child_ids", "dependent_ids"):
            if field_name in vals:
                former_relatives |= self.sudo()[field_name]
        result = super(ProjectTask, self.with_context(is_schedule_nested=True)).write(vals)
        family = self._with_subtasks() if is_family_changed else self.sudo()
        family._keep_schedule_changes(former_values, "planned_not_before" in vals)
        (self | former_relatives.exists().with_env(self.env))._auto_schedule()
        return result

    def unlink(self):
        """The tasks that waited for a deleted task, or for a parent it gave its dates, follow what is left."""
        tasks = self._with_subtasks()
        waiting_tasks = (tasks.dependent_ids | tasks.parent_id) - tasks
        result = super().unlink()
        waiting_tasks.exists().with_env(self.env)._auto_schedule()
        return result

    def _resolve_copied_dependencies(self, copied_tasks):
        """Core makes the tasks that wait for the original wait for its copy too. Scheduled automatically,
        they would move behind every next occurrence of a recurring task and every copy: they stay with
        the original."""
        super()._resolve_copied_dependencies(copied_tasks.with_context(is_schedule_nested=True))
        copies = copied_tasks._with_subtasks().with_context(is_schedule_nested=True)
        for task_copy in copies.filtered(lambda task: task.project_id.is_auto_scheduled):
            outside_tasks = task_copy.dependent_ids - copies
            if outside_tasks:
                task_copy.dependent_ids = [Command.unlink(task.id) for task in outside_tasks]

    def _auto_schedule(self):
        """Move the tasks that depend on these, and these themselves, in the projects that switched it on,
        and return the new dates by task. An import delays it to its end: it changes tasks one by one."""
        if self.env.context.get("is_schedule_nested") or self.env.context.get("is_auto_schedule_delayed"):
            return {}
        if not self or not self.env["project.project"].sudo().search_count([("is_auto_scheduled", "=", True)], limit=1):
            return {}
        return TaskSchedule(self).apply()

    def _with_subtasks(self):
        tasks = self.sudo()
        while subtasks := tasks.child_ids - tasks:
            tasks |= subtasks
        return tasks

    def _get_linked_subtasks(self, vals_list):
        """The present tasks that child_ids commands make sub-tasks, with the sub-tasks of their own."""
        task_ids = set()
        for vals in vals_list:
            for command in vals.get("child_ids") or ():
                if command[0] in (Command.LINK, Command.UPDATE):
                    task_ids.add(command[1])
                elif command[0] == Command.SET:
                    task_ids.update(command[2])
        return self.browse(task_ids)._with_subtasks()

    def _get_schedule_values(self):
        """What a change is told by: {task id: (scheduled automatically, start, end, closed)}."""
        return {
            task.id: (
                task.project_id.is_auto_scheduled,
                task.planned_date_start,
                task.planned_date_end,
                task.is_closed,
            )
            for task in self.sudo()
        }

    def _keep_schedule_changes(self, former_values, is_start_kept):
        """After a write: date the closing of the tasks just closed, forget the one of those reopened,
        and keep the dates that changed, or came into a project scheduled automatically, as chosen."""
        # an import reads the working time once for all of its tasks
        work_times = self.env.context.get("schedule_work_times") or WorkTimes()
        for task in self.sudo().with_context(is_schedule_nested=True):
            was_scheduled, *former_dates, was_closed = former_values.get(task.id, (False, False, False, False))
            if task.is_closed != was_closed:
                task.closed_on = task.is_closed and fields.Datetime.now()
            start, end = task.planned_date_start, task.planned_date_end
            if not was_scheduled or [start, end] != former_dates:
                is_start_moved = not was_scheduled or (start or end) != (former_dates[0] or former_dates[1])
                task._keep_chosen_dates(is_start_kept or not is_start_moved, work_times)

    def _keep_chosen_dates(self, is_start_kept=False, work_times=None):
        """Keep the dates these tasks have now as chosen by hand, in the projects scheduled automatically:
        their start as the earliest one, unless it is_start_kept as it is, and their working hours. A
        task planned from its sub-tasks has none of its own."""
        work_times = work_times or WorkTimes()
        for task in self.sudo().with_context(is_schedule_nested=True):
            if not task.project_id.is_auto_scheduled or task.is_planned_from_subtasks:
                continue
            start, end = task.planned_date_start, task.planned_date_end
            vals = {"planned_work_hours": work_times.get(task).get_hours_between(start, end) if start and end else 0}
            if not is_start_kept:
                vals["planned_not_before"] = start or end
            task.write(vals)

    def _get_schedule_finish(self, planned_end):
        """The moment the tasks that depend on this one wait for, False when it holds none: the planned
        end, the moment it was closed for a task Done, none for a task Cancelled, archived or a template."""
        self.ensure_one()
        if not self.active or self.state == "1_canceled" or self.has_template_ancestor:
            return False
        if self.is_closed:
            # closed before the module dated it: the last change of its state or stage
            return self.closed_on or self.date_last_stage_update or planned_end
        return planned_end

    def _get_dependency_min_days(self, work_time, lags):
        """By predecessor, the first day this task may start on: the day the predecessor ends, or the day
        its lag is over. A predecessor that holds none has no entry.

        :param lags: {predecessor id: lag days} of this task
        """
        self.ensure_one()
        min_days = {}
        for predecessor in self.depend_on_ids.sudo():
            finish = predecessor._get_schedule_finish(predecessor.planned_date_end)
            if finish:
                lag = lags.get(predecessor.id)
                first_moment = work_time.get_start_after(finish, lag) if lag else finish
                min_days[predecessor.id] = fields.Date.to_string(self._gantt_local_date(first_moment))
        return min_days

    def _log_auto_schedule_move(self, former_dates, cause):
        """Tell in the chatter what moved the task: by its key alone, as its readers may not read it."""
        self.ensure_one()

        def window(dates):
            return " → ".join(format_datetime(self.env, date) for date in dates if date)

        body = _(
            "Auto-scheduling moved the planned dates from %(former)s to %(new)s (%(timezone)s).",
            former=window(former_dates),
            new=window((self.planned_date_start, self.planned_date_end)),
            timezone=self.env.tz,
        )
        if cause:
            body += " " + _("The task waits for %s.", cause.key or _("another task"))
        self._message_log(body=Markup("<p>%s</p>") % body)
