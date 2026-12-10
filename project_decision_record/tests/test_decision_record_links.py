from datetime import datetime

from odoo import Command
from odoo.tests.common import tagged

from .common import DecisionRecordCommon

PAST_WRITE_DATE = datetime(2020, 1, 1)
AMENDED_BY_REFUSAL = "Amended By follows the Amends of other decision records and cannot be changed here"


@tagged("post_install", "-at_install")
class TestDecisionRecordLinks(DecisionRecordCommon):
    def _set_past_write_date(self, records):
        """In a test every write shares the transaction's timestamp: a write shows as a later date."""
        self.env.flush_all()
        self.env.cr.execute(
            "UPDATE project_decision_record SET write_date = %s WHERE id IN %s", (PAST_WRITE_DATE, tuple(records.ids))
        )
        records.invalidate_recordset(["write_date"])

    def _get_write_dates(self, records):
        self.env.flush_all()
        records.invalidate_recordset(["write_date"])
        return set(records.mapped("write_date"))

    def test_amending_record_lists_on_the_amended_ones_without_state_change(self):
        accepted = self._create_record("Accepted", state="accepted")
        amending = self._create_record("Amending", user=self.user_dev)
        amending.with_user(self.user_dev).amends_ids = accepted
        self.assertEqual(accepted.amended_by_ids, amending)
        self.assertEqual(accepted.state, "accepted")
        amended_draft = self._create_record("Amended draft", user=self.user_dev)
        amending.with_user(self.user_dev).amends_ids = [Command.link(amended_draft.id)]
        self.assertEqual(amended_draft.amended_by_ids, amending)
        self.assertEqual(amending.amends_ids, accepted | amended_draft)
        self.assertEqual(amending.state, "draft")

    def test_amended_by_cannot_be_written(self):
        accepted = self._create_record("Accepted", state="accepted")
        retired = self._create_record("Retired", state="retired")
        draft = self._create_record("Own draft", user=self.user_dev)
        amending_accepted = self._create_record("Amending", state="accepted", amends_ids=[Command.link(draft.id)])
        as_dev = draft.with_user(self.user_dev)
        with self.assertRefused(AMENDED_BY_REFUSAL):
            as_dev.write({"amended_by_ids": [Command.link(retired.id), Command.link(accepted.id)]})
        with self.assertRefused(AMENDED_BY_REFUSAL):
            as_dev.write({"amended_by_ids": [Command.unlink(amending_accepted.id)]})
        with self.assertRefused(AMENDED_BY_REFUSAL):
            self._create_record(user=self.user_dev, amended_by_ids=[Command.link(accepted.id)])
        with self.assertRefused(AMENDED_BY_REFUSAL):
            self.DecisionRecord.with_user(self.user_dev).with_context(
                default_amended_by_ids=[accepted.id, retired.id]
            ).create({"name": "Defaulted", "project_id": self.project.id})
        self.env["ir.default"].with_user(self.user_dev).set(
            "project.decision.record", "amended_by_ids", [accepted.id], user_id=True
        )
        with self.assertRefused(AMENDED_BY_REFUSAL):
            self._create_record("User default", user=self.user_dev)

    def test_amended_by_is_readonly_so_the_import_dialog_leaves_it_out(self):
        field_description = self.DecisionRecord.fields_get(["amended_by_ids"], ["readonly"])["amended_by_ids"]
        self.assertTrue(field_description["readonly"])

    def test_record_cannot_amend_itself(self):
        record = self._create_record(user=self.user_dev)
        with self.assertRefused("cannot amend itself"):
            record.with_user(self.user_dev).amends_ids = record

    def test_task_links_decided_records_without_writing_them(self):
        accepted = self._create_record("Accepted", state="accepted")
        superseded = self._create_record("Superseded", state="superseded", superseded_by_id=accepted.id)
        records = accepted | superseded
        self._set_past_write_date(records)
        message_count = len(records.message_ids)
        task_as_dev = self.task.with_user(self.user_dev)
        task_as_dev.decision_record_ids = [Command.link(record.id) for record in records]
        self.assertEqual(task_as_dev.decision_record_ids, records)
        self.assertEqual(superseded.task_ids, self.task)
        task_as_dev.decision_record_ids = [Command.unlink(superseded.id)]
        self.assertEqual(task_as_dev.decision_record_ids, accepted)
        self.assertEqual(self._get_write_dates(records), {PAST_WRITE_DATE})
        self.assertEqual(len(records.message_ids), message_count)

    def test_record_form_task_change_on_superseded_refused(self):
        accepted = self._create_record("Accepted", state="accepted")
        superseded = self._create_record("Superseded", state="superseded", superseded_by_id=accepted.id)
        with self.assertRefused("A superseded decision record cannot be changed"):
            superseded.with_user(self.manager).task_ids = self.task

    def test_body_markdown_keeps_headings_items_and_links(self):
        record = self._create_record(
            body='<h1>Heading</h1><ul><li>item</li></ul><p><a href="https://example.com/page">text</a></p>'
        )
        for expected_part in ("# Heading", "- item", "[text](https://example.com/page)"):
            self.assertIn(expected_part, record.body_markdown)

    def test_module_names_sorted_and_false_without_modules(self):
        modules = self.env["ir.module.module"].search([("name", "in", ("mail", "base"))])
        record = self._create_record(user=self.user_dev, module_ids=[Command.set(modules.ids)])
        self.assertEqual(record.with_user(self.user_dev).module_names, "base, mail")
        self.assertFalse(self._create_record(user=self.user_dev).module_names)

    def test_body_edit_moves_write_date(self):
        record = self._create_record(user=self.user_dev)
        self._set_past_write_date(record)
        record.with_user(self.user_dev).body = "<p>Changed</p>"
        self.assertGreater(record.write_date, PAST_WRITE_DATE)

    def test_only_installed_module_can_be_added(self):
        Module = self.env["ir.module.module"]
        base_module = Module.search([("name", "=", "base")])
        # No module of the test is "installed": ir.module.module caches those past the rollback.
        upgrading_module, absent_module = Module.create(
            [
                {"name": "project_decision_record_upgrading", "shortdesc": "Upgrading", "state": "to upgrade"},
                {"name": "project_decision_record_absent", "shortdesc": "Absent", "state": "uninstalled"},
            ]
        )
        record = self._create_record(user=self.user_dev, module_ids=[Command.set((base_module | upgrading_module).ids)])
        with self.assertRefused("Only an installed module can be added", absent_module.name):
            self._create_record(user=self.user_dev, module_ids=[Command.set(absent_module.ids)])
        with self.assertRefused("Only an installed module can be added", absent_module.name):
            record.with_user(self.user_dev).module_ids = [Command.link(absent_module.id)]
        upgrading_module.state = "uninstalled"
        record.with_user(self.user_dev).write({"name": "Kept", "module_ids": [Command.unlink(base_module.id)]})
        self.assertEqual(record.module_ids, upgrading_module)
