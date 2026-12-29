from collections import defaultdict
from datetime import timedelta
from functools import cache

from odoo import api, fields, models

from ..work_time import WorkTimes
from .project_task_schedule import TaskSchedule

# The chart can be moved this far beyond its tasks.
GANTT_PAN_MARGIN = timedelta(days=366)


class ProjectProject(models.Model):
    _inherit = "project.project"

    is_auto_scheduled = fields.Boolean(
        string="Auto-schedule Dependent Tasks",
        tracking=True,
        help="A task moves with the tasks it depends on: it starts at the first working moment after they end,"
        " by the working schedule of its assignees. A start chosen by hand is kept as the earliest one.",
    )
    auto_schedule_notice = fields.Char(compute="_compute_auto_schedule_notice")

    @api.depends("is_auto_scheduled", "allow_task_dependencies")
    def _compute_auto_schedule_notice(self):
        """What the switch would do, told on the form before it is saved."""
        for project in self:
            saved_project = project._origin
            if not saved_project or not project._is_auto_schedule_on() or saved_project._is_auto_schedule_on():
                project.auto_schedule_notice = False
                continue
            count = len(TaskSchedule(saved_project._get_waiting_tasks(), saved_project).place())
            if count:
                notice = self.env._("Tasks that start before the ones they depend on end, and move on save: %s", count)
            else:
                notice = self.env._("No task moves on save: every one starts after the tasks it depends on.")
            project.auto_schedule_notice = notice

    @api.model_create_multi
    def create(self, vals_list):
        projects = super().create(vals_list)
        projects.filtered(lambda project: project._is_auto_schedule_on())._start_auto_schedule()
        return projects

    def write(self, vals):
        if not {"is_auto_scheduled", "allow_task_dependencies"} & vals.keys():
            return super().write(vals)
        projects_off = self.filtered(lambda project: not project._is_auto_schedule_on())
        # core writes the state of the tasks within this write, before their present starts are kept
        nested_self = self.with_context(is_schedule_nested=True)
        result = super(ProjectProject, nested_self).write(vals)
        projects_off.filtered(lambda project: project._is_auto_schedule_on())._start_auto_schedule()
        return result

    def _is_auto_schedule_on(self):
        self.ensure_one()
        return self.is_auto_scheduled and self.allow_task_dependencies

    def _get_waiting_tasks(self):
        # sudo: the switch reaches every task of the project, whoever sets it
        return (
            self.env["project.task"]
            .sudo()
            .search([("project_id", "in", self.ids), ("depend_on_ids", "!=", False), ("is_closed", "=", False)])
        )

    def _start_auto_schedule(self):
        """Keep the present start of the open tasks as their earliest one, then move those that start
        before the tasks they depend on end."""
        dated_tasks = [
            ("project_id", "in", self.ids),
            ("is_closed", "=", False),
            "|",
            ("planned_date_start", "!=", False),
            ("planned_date_end", "!=", False),
        ]
        self.env["project.task"].sudo().search(dated_tasks)._keep_chosen_dates()
        self._get_waiting_tasks().with_env(self.env)._auto_schedule()

    @api.model
    def _get_gantt_schedule(self, tasks):
        """What the chart draws of the working time of tasks: {"tasks": {task id: values}, "time_off": {name:
        periods}}. A task's values are `depend_on_min_days`, by predecessor the first day the task may
        start on, and `time_off`, the name of the periods when all of its assignees are off for a leave or
        a public holiday; "user_<id>" names those of one person. A period is [start, end], UTC: no reason
        and no kind, as the reader may not read the leaves of others. A public holiday is a period of its
        own, also in the middle of a leave, so that the chart draws it once for all."""
        work_times = WorkTimes()
        dates = [date for task in tasks for date in (task.planned_date_start, task.planned_date_end) if date]
        now = fields.Datetime.now()
        start, end = min(dates, default=now) - GANTT_PAN_MARGIN, max(dates, default=now) + GANTT_PAN_MARGIN
        lags = defaultdict(dict)
        for lag in self.env["project.task.dependency.lag"].sudo().search([("task_id", "in", tasks.ids)]):
            lags[lag.task_id.id][lag.depends_on_id.id] = lag.lag_days

        time_off = {}

        @cache
        def get_holidays(company):
            return work_times.get_of_users(self.env["res.users"], company).get_time_off(start, end)

        def name_time_off(name, work_time):
            if name not in time_off:
                holidays = get_holidays(work_time.company)
                periods = work_time.get_time_off(start, end)
                time_off[name] = sorted(
                    [fields.Datetime.to_string(bound.replace(tzinfo=None)) for bound in period[:2]]
                    for part in (periods & holidays, periods - holidays)
                    for period in part
                )
            return name

        task_values = {}
        for task in tasks:
            work_time = work_times.get(task)
            people = "_".join(str(user_id) for user_id in sorted(task.user_ids.ids))
            task_values[task.id] = {
                "depend_on_min_days": task._get_dependency_min_days(work_time, lags[task.id]),
                "time_off": name_time_off("people_%s_%s" % (people, work_time.company.id), work_time),
            }
        for user in tasks.user_ids:
            name_time_off("user_%s" % user.id, work_times.get_of_users(user, user.sudo().company_id))
        return {"tasks": task_values, "time_off": time_off}
