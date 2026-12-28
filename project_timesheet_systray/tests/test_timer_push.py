import json

from odoo import Command, fields
from odoo.tests.common import tagged

from odoo.addons.project_timesheet_systray.models.account_analytic_line import TIMER_NOTIFICATION

from .common import TimesheetSystrayCase


@tagged("post_install", "-at_install")
class TestTimerPush(TimesheetSystrayCase):
    """The header item loads its data when the server says so: no change of a running timer may go unsaid."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.task = cls._create_task("Pushed Task", cls.stage_in_progress, cls.user_dev1)

    def _pushed_users(self, change):
        """`change()` and the logins of the users told."""
        self.env.cr.precommit.run()
        self.env["bus.bus"].sudo().search([]).unlink()
        result = change()
        self.env.cr.precommit.run()
        users = self.env["res.users"]
        channels = [
            json.loads(notification.channel)
            for notification in self.env["bus.bus"].sudo().search([])
            if json.loads(notification.message)["type"] == TIMER_NOTIFICATION
        ]
        for _dbname, model_name, _user_id in channels:
            self.assertEqual(model_name, "res.users")
        return result, sorted({users.browse(user_id).login for _dbname, _model_name, user_id in channels})

    def test_start_and_stop_in_the_header_tell_the_user(self):
        dev1 = self.user_dev1.login
        started, pushed = self._pushed_users(
            lambda: self._call_route(self.user_dev1, "start_timer", task_id=self.task.id)
        )
        self.assertEqual(pushed, [dev1])
        timer_id = started["timesheet"]["id"]
        _stopped, pushed = self._pushed_users(
            lambda: self._call_route(self.user_dev1, "stop_timer", timesheet_id=timer_id)
        )
        self.assertEqual(pushed, [dev1])

    def test_a_running_timer_changed_by_someone_else_tells_its_user(self):
        timer = self._create_timesheet(self.task, self.user_dev1, self.employee_dev1)
        changes = {
            "its start": lambda: timer.write({"date_time": fields.Datetime.subtract(timer.date_time, hours=1)}),
            "its hours": lambda: timer.write({"unit_amount": 1}),
            "no hours again": lambda: timer.write({"unit_amount": 0}),
            "its end": lambda: timer.unlink(),
        }
        for name, change in changes.items():
            with self.subTest(change=name):
                self.assertEqual(self._pushed_users(change)[1], [self.user_dev1.login])

    def test_a_timer_given_to_another_user_tells_both(self):
        timer = self._create_timesheet(self.task, self.user_dev1, self.employee_dev1)
        change = {"employee_id": self.employee_dev2.id, "user_id": self.user_dev2.id}
        _result, pushed = self._pushed_users(lambda: timer.write(change))
        self.assertEqual(pushed, [self.user_dev1.login, self.user_dev2.login])

    def test_lines_that_run_no_timer_tell_nobody(self):
        logged, pushed = self._pushed_users(
            lambda: self._create_timesheet(self.task, self.user_dev1, self.employee_dev1, unit_amount=2)
        )
        self.assertEqual(pushed, [])
        self.assertEqual(self._pushed_users(lambda: logged.write({"unit_amount": 3, "name": "Corrected"}))[1], [])
        self.assertEqual(self._pushed_users(lambda: logged.unlink())[1], [])
        timer = self._create_timesheet(self.task, self.user_dev1, self.employee_dev1)
        self.assertEqual(self._pushed_users(lambda: timer.write({"name": "Another description"}))[1], [])
        plan = self.env["account.analytic.plan"].create({"name": "Pushed Plan"})
        account = self.env["account.analytic.account"].create({"name": "Pushed Account", "plan_id": plan.id})
        no_project = {"name": "No time line", "account_id": account.id, "user_id": self.user_dev1.id, "amount": 5}
        _line, pushed = self._pushed_users(lambda: self.env["account.analytic.line"].create(no_project))
        self.assertEqual(pushed, [], "an analytic line of no project is no timer")

    def test_a_timer_on_a_project_the_user_does_not_read_tells_them(self):
        private = self.env["project.project"].create(
            {
                "name": "Private Pushed Project",
                "privacy_visibility": "followers",
                "allow_timesheets": True,
                "type_ids": [Command.set(self.stage_in_progress.ids)],
            }
        )
        _line, pushed = self._pushed_users(
            lambda: self._create_running_line_without_task(private, self.user_dev1, self.employee_dev1)
        )
        self.assertEqual(pushed, [self.user_dev1.login])
