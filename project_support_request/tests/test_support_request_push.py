import json

from odoo import Command
from odoo.tests import new_test_user
from odoo.tests.common import TransactionCase, tagged

from odoo.addons.project_support_request.models.project_task import REQUESTS_NOTIFICATION


@tagged("post_install", "-at_install")
class TestSupportRequestPush(TransactionCase):
    """The header item loads its counts when the server says so: no change of them may go unsaid."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.stage_open, cls.stage_done = cls.env["project.task.type"].create(
            [{"name": "Backlog", "sequence": 1}, {"name": "Done", "sequence": 2, "fold": True}]
        )
        cls.project, cls.project_plain = cls.env["project.project"].create(
            [
                {
                    "name": name,
                    "is_ai_driven": True,
                    "type_ids": [Command.set((cls.stage_open | cls.stage_done).ids)],
                }
                for name in ("Project That Develops This Odoo", "Another Project")
            ]
        )
        cls.env["project.project"].with_context(active_test=False).search(
            [("develops_this_odoo", "=", True)]
        ).develops_this_odoo = False
        cls.project.develops_this_odoo = True
        cls.filer = new_test_user(cls.env, login="support_push_filer", groups="base.group_user")
        cls.other_filer = new_test_user(cls.env, login="support_push_other", groups="base.group_user")
        cls.portal_user = new_test_user(cls.env, login="support_push_portal", groups="base.group_portal")

    def _create_request(self, project=None, users=None):
        return self.env["project.task"].create(
            {
                "name": "Pushed Request",
                "project_id": (project or self.project).id,
                "stage_id": self.stage_open.id,
                "task_type": "bug",
                "uat_user_ids": [Command.set((users or self.filer).ids)],
            }
        )

    def _pushed_logins(self, change):
        self.env.flush_all()
        self.env.cr.precommit.run()
        self.env["bus.bus"].sudo().search([]).unlink()
        change()
        self.env.flush_all()
        self.env.cr.precommit.run()
        channels = [
            json.loads(notification.channel)
            for notification in self.env["bus.bus"].sudo().search([])
            if json.loads(notification.message)["type"] == REQUESTS_NOTIFICATION
        ]
        for _dbname, model_name, _user_id in channels:
            self.assertEqual(model_name, "res.users")
        return sorted({self.env["res.users"].browse(user_id).login for _dbname, _model_name, user_id in channels})

    def test_every_change_of_the_counts_tells_the_filer(self):
        filer = [self.filer.login]
        self.assertEqual(self._pushed_logins(self._create_request), filer)
        request = self._create_request()
        changes = {
            "done": lambda: request.write({"stage_id": self.stage_done.id}),
            "open again": lambda: request.write({"stage_id": self.stage_open.id}),
            "no bug": lambda: request.write({"task_type": "feature"}),
            "archived": lambda: request.action_archive(),
            "restored": lambda: request.action_unarchive(),
            "moved out": lambda: request.write({"project_id": self.project_plain.id}),
            "moved in": lambda: request.write({"project_id": self.project.id}),
            "deleted": lambda: request.unlink(),
        }
        for name, change in changes.items():
            with self.subTest(change=name):
                self.assertEqual(self._pushed_logins(change), filer)

    def test_a_request_given_to_another_user_tells_both(self):
        request = self._create_request()
        self.assertEqual(
            self._pushed_logins(lambda: request.write({"uat_user_ids": [Command.set(self.other_filer.ids)]})),
            [self.filer.login, self.other_filer.login],
        )

    def test_a_request_moved_or_deleted_with_its_parent_tells_its_filer(self):
        parent = self._create_request(users=self.other_filer)
        child = self._create_request()
        child.parent_id = parent
        self.env.flush_all()
        both = [self.filer.login, self.other_filer.login]
        self.assertEqual(self._pushed_logins(lambda: parent.write({"project_id": self.project_plain.id})), both)
        self.assertEqual(child.project_id, self.project_plain, "Odoo moves the sub-task along")
        parent.project_id = self.project
        self.assertEqual(self._pushed_logins(parent.unlink), both)
        self.assertFalse(child.exists(), "Odoo deletes the sub-task along")

    def test_what_changes_no_count_tells_nobody(self):
        request = self._create_request()
        self.assertEqual(self._pushed_logins(lambda: request.write({"name": "Renamed", "description": "Text"})), [])
        self.assertEqual(self._pushed_logins(lambda: self._create_request(self.project_plain)), [])
        self.assertEqual(self._pushed_logins(lambda: self._create_request(users=self.portal_user)), [])
