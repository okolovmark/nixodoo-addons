from unittest.mock import patch

from odoo import Command
from odoo.exceptions import AccessError
from odoo.tests import Form, tagged

from ..models.project_project import ProjectProject
from .common import DecisionRecordCommon


@tagged("post_install", "-at_install")
class TestDecisionRecordAccess(DecisionRecordCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.portal_user = (
            cls.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                {
                    "name": "Decision Portal",
                    "login": "project_decision_record_portal",
                    "email": "decision.portal@example.com",
                    "groups_id": [Command.set(cls.env.ref("base.group_portal").ids)],
                }
            )
        )
        cls.hidden_project = cls.env["project.project"].create(
            {"name": "Followers Only", "key": "HIDDEN", "privacy_visibility": "followers"}
        )

    def test_project_user_creates_and_edits_drafts(self):
        record = self._create_record(user=self.user_dev, body="<p>Draft</p>")
        self.assertEqual((record.state, record.key), ("draft", "PROJ-ADR-1"))
        record.with_user(self.user_dev).write({"name": "Own draft"})
        record.with_user(self.user_lead).write({"name": "Another project user's edit"})
        self.assertEqual(record.name, "Another project user's edit")

    def test_project_user_cannot_accept(self):
        record = self._create_record(user=self.user_dev)
        self.assertFalse(record.with_user(self.user_dev).is_manageable)
        with self.assertRaises(AccessError):
            record.with_user(self.user_dev).action_accept()

    def test_project_user_cannot_edit_accepted(self):
        record = self._create_record(state="accepted")
        with self.assertRaises(AccessError):
            record.with_user(self.user_dev).write({"name": "Changed"})
        with self.assertRaises(AccessError):
            record.with_user(self.user_dev).action_retire()

    def test_project_user_cannot_create_another_state_or_number(self):
        with self.assertRaises(AccessError):
            self._create_record(user=self.user_dev, state="accepted")
        with self.assertRaises(AccessError):
            self._create_record(user=self.user_dev, number=5)
        with self.assertRaises(AccessError):
            self.DecisionRecord.with_user(self.user_dev).with_context(default_state="accepted").create(
                {"name": "Decision", "project_id": self.project.id}
            )

    def test_project_manager_accepts_supersedes_retires_and_edits_accepted(self):
        record = self._create_record(user=self.user_dev)
        replacement = self._create_record("Replacement", user=self.user_dev)
        self.assertTrue(record.with_user(self.manager).is_manageable)
        (record | replacement).with_user(self.manager).action_accept()
        record.with_user(self.manager).write({"name": "Edited once accepted", "body": "<p>Edited</p>"})
        record.with_user(self.manager).write({"state": "superseded", "superseded_by_id": replacement.id})
        replacement.with_user(self.manager).action_retire()
        self.assertEqual(record.name, "Edited once accepted")
        self.assertEqual((record.state, replacement.state), ("superseded", "retired"))

    def test_editable_flag_follows_the_state_and_who_manages(self):
        draft = self._create_record(user=self.user_dev)
        accepted = self._create_record("Accepted", state="accepted")
        superseded = self._create_record("Superseded", state="superseded", superseded_by_id=accepted.id)
        retired = self._create_record("Retired", state="retired")
        for user, record, is_editable in (
            (self.user_dev, draft, True),
            (self.user_dev, accepted, False),
            (self.manager, accepted, True),
            (self.user_dev, superseded, False),
            (self.manager, superseded, False),
            (self.user_dev, retired, False),
            (self.manager, retired, False),
        ):
            with self.subTest(user=user.login, record=record.name):
                self.assertEqual(record.with_user(user).is_editable, is_editable)

    def test_new_record_is_editable_with_the_create_right(self):
        employee = self._create_user(
            "Decision Employee", "project_decision_record_employee", "decision.employee@example.com"
        )
        for user, is_editable in ((self.user_dev, True), (employee, False)):
            with self.subTest(user=user.login):
                new_record = self.DecisionRecord.with_user(user).new({"project_id": self.project.id, "state": "draft"})
                self.assertEqual(new_record.is_editable, is_editable)

    def test_new_record_is_editable_when_its_project_lets_the_user_create(self):
        self.assertTrue(self.project.with_user(self.user_dev)._may_create_decision_records())
        DecisionRecord = self.DecisionRecord.with_user(self.user_dev)
        self.assertTrue(DecisionRecord.new({"project_id": self.project.id}).is_editable)
        with patch.object(type(self.project), "_may_create_decision_records", return_value=False):
            self.assertFalse(DecisionRecord.new({"project_id": self.project.id}).is_editable)

    def test_create_refused_where_the_project_says_no_draws_no_number(self):
        self._create_record(user=self.user_dev)
        project_cls = type(self.project)
        # a module installed alongside may word the refusal its own way
        base_refusal = ProjectProject._get_decision_record_create_refusal
        with patch.object(project_cls, "_may_create_decision_records", return_value=False):
            with patch.object(project_cls, "_get_decision_record_create_refusal", base_refusal):
                with self.assertRaises(AccessError) as refusal:
                    self._create_record(user=self.user_dev)
            self.assertEqual(self._create_record().key, "PROJ-ADR-2", "the superuser is never refused")
        self.assertEqual(
            refusal.exception.args[0], "You cannot create decision records in the project %s." % self.project.name
        )

    def test_form_fields_readonly_unless_editable(self):
        accepted = self._create_record("Accepted", state="accepted")
        for user, is_readonly in ((self.user_dev, True), (self.manager, False)):
            record_form = Form(accepted.with_user(user))
            for field_name in ("name", "body", "amends_ids", "task_ids", "module_ids"):
                with self.subTest(user=user.login, field=field_name):
                    self.assertEqual(bool(record_form._get_modifier(field_name, "readonly")), is_readonly)

    def test_portal_user_reads_nothing(self):
        record = self._create_record()
        DecisionRecord = self.DecisionRecord.with_user(self.portal_user)
        self.assertFalse(DecisionRecord.browse().has_access("read"))
        with self.assertRaises(AccessError):
            record.with_user(self.portal_user).read(["name"])

    def test_user_who_cannot_read_the_project_sees_none_of_its_records(self):
        record = self._create_record(project=self.hidden_project)
        self.task.decision_record_ids = record
        # the superuser's write left the link in the cache, which a read takes without any rule
        self.env.flush_all()
        self.env.invalidate_all()
        as_dev = self.DecisionRecord.with_user(self.user_dev)
        self.assertFalse(as_dev.search([("id", "=", record.id)]))
        self.assertFalse(as_dev.name_search("HIDDEN"))
        self.assertFalse(self.task.with_user(self.user_dev).decision_record_ids)
        self.assertEqual(self.hidden_project.with_user(self.user_dev).decision_record_count, 0)
        with self.assertRaises(AccessError):
            record.with_user(self.user_dev).read(["name"])
        self.assertEqual(self.DecisionRecord.with_user(self.manager).search([("id", "=", record.id)]), record)

    def test_user_who_cannot_read_the_project_changes_none_of_its_records(self):
        record = self._create_record(project=self.hidden_project)
        as_dev = record.with_user(self.user_dev)
        with self.assertRaises(AccessError):
            as_dev.check_access("write")
        with self.assertRaises(AccessError):
            as_dev.write({"name": "Changed"})
        with self.assertRaises(AccessError):
            as_dev.unlink()

    def test_a_record_deleted_meanwhile_is_let_through_as_core_lets_a_missing_record(self):
        deleted_record = self._create_record("Deleted")
        kept_record = self._create_record("Kept")
        hidden_record = self._create_record("Hidden", project=self.hidden_project)
        self.env.flush_all()
        self.env.cr.execute("DELETE FROM project_decision_record WHERE id = %s", [deleted_record.id])
        self.env.invalidate_all()
        as_dev = (deleted_record | kept_record | hidden_record).with_user(self.user_dev)
        for operation in ("read", "write"):
            self.assertEqual(
                as_dev._filtered_access(operation), (deleted_record | kept_record).with_user(self.user_dev), operation
            )

    def test_project_counts_the_records_its_reader_reads(self):
        self._create_record(user=self.user_dev)
        self._create_record("Second", user=self.user_dev)
        self.assertEqual(self.project.with_user(self.user_dev).decision_record_count, 2)
        action = self.project.with_user(self.user_dev).action_view_decision_records()
        self.assertEqual(action["domain"], [("project_id", "=", self.project.id)])
        self.assertEqual(action["context"], {"default_project_id": self.project.id})

    def test_project_counts_no_record_for_a_user_without_access_to_records(self):
        self._create_record()
        employee = self._create_user(
            "Decision Employee", "project_decision_record_employee", "decision.employee@example.com"
        )
        self.assertEqual(self.project.with_user(employee).decision_record_count, 0)

    def test_user_without_the_create_right_draws_no_number(self):
        employee = self._create_user(
            "Decision Employee", "project_decision_record_employee", "decision.employee@example.com"
        )
        self.assertFalse(self.DecisionRecord.with_user(employee).browse().has_access("create"))
        self._create_record(user=self.user_dev)
        with self.assertRaises(AccessError):
            self._create_record(user=employee)
        self.assertEqual(self._create_record(user=self.user_dev).key, "PROJ-ADR-2")

    def test_batch_refused_on_a_later_record_draws_no_number(self):
        self._create_record(user=self.user_dev)
        with self.assertRaises(AccessError):
            self.DecisionRecord.with_user(self.user_dev).create(
                [
                    {"name": "Draft", "project_id": self.project.id},
                    {"name": "Accepted", "project_id": self.project.id, "state": "accepted"},
                ]
            )
        self.assertEqual(self._create_record(user=self.user_dev).key, "PROJ-ADR-2")

    def test_settings_admin_manages_decision_records(self):
        settings_admin = self._create_project_user(
            "Decision Settings Admin", "project_decision_record_settings_admin", "decision.settings@example.com"
        )
        settings_admin.groups_id = [Command.link(self.env.ref("base.group_system").id)]
        self.assertFalse(settings_admin.has_group("project.group_project_manager"))
        record = self._create_record(user=self.user_dev)
        self.assertTrue(self.project.with_user(settings_admin)._may_manage_decision_records())
        record.with_user(settings_admin).action_accept()
        self.assertEqual(record.state, "accepted")
