from lxml import etree

from odoo import fields
from odoo.exceptions import UserError
from odoo.tests import Form, tagged
from odoo.tests.common import TransactionCase

from odoo.addons.base.models.ir_model import MODULE_UNINSTALL_FLAG

from .common import DecisionRecordCommon

SUPERSEDED_READ_ONLY = "A superseded decision record cannot be changed. Create a new record instead."
RETIRED_READ_ONLY = "A retired decision record cannot be changed. Create a new record instead."


@tagged("post_install", "-at_install")
class TestDecisionRecordStates(DecisionRecordCommon):
    def _create_superseded(self):
        replacement = self._create_record("Replacement", state="accepted")
        return self._create_record(state="superseded", superseded_by_id=replacement.id)

    def _assert_open_to_mail(self, record):
        """Posting, attaching and following write mail.thread fields only, in every state."""
        as_dev = record.with_user(self.user_dev)
        as_dev.message_post(body="Still open to notes", attachments=[("note.txt", b"note")])
        as_dev.message_subscribe(partner_ids=self.user_dev.partner_id.ids)
        self.assertTrue(record.message_attachment_count)
        self.assertIn(self.user_dev.partner_id, record.message_partner_ids)

    def test_draft_edit_posts_no_note(self):
        record = self._create_record(user=self.user_dev, body="<p>First</p>")
        record.with_user(self.user_dev).write({"name": "Renamed", "body": "<p>Second</p>"})
        self.assertEqual(record.name, "Renamed")
        self.assertEqual(record.body_markdown, "Second")
        self.assertFalse(self._get_body_notes(record))

    def test_accepted_body_edit_posts_one_markdown_diff_note(self):
        record = self._create_record(body="<p>Kept line</p><p>Old line</p>", state="accepted")
        record.with_user(self.manager).write({"body": "<p>Kept line</p><p>New line</p>"})
        note = self._get_body_notes(record)
        self.assertEqual(len(note), 1)
        self.assertEqual(note.author_id, self.manager.partner_id)
        for expected_part in (self.manager.name, "--- before", "+++ after", " Kept line", "-Old line", "+New line"):
            self.assertIn(expected_part, note.body)

    def test_accepted_body_edit_without_markdown_change_posts_no_note(self):
        record = self._create_record(body="<p>Same text</p>", state="accepted")
        record.with_user(self.manager).write({"body": "<p><span>Same text</span></p>", "name": "Renamed"})
        self.assertFalse(self._get_body_notes(record))

    def test_superseded_record_is_read_only(self):
        record = self._create_superseded()
        with self.assertRefused(SUPERSEDED_READ_ONLY):
            record.with_user(self.manager).write({"name": "Changed"})
        with self.assertRefused(SUPERSEDED_READ_ONLY):
            record.write({"body": "<p>Changed by the superuser</p>"})
        self._assert_open_to_mail(record)

    def test_retired_record_is_read_only(self):
        record = self._create_record(state="retired")
        with self.assertRefused(RETIRED_READ_ONLY):
            record.with_user(self.manager).write({"name": "Changed"})
        with self.assertRefused(RETIRED_READ_ONLY):
            record.write({"body": "<p>Changed by the superuser</p>"})
        self._assert_open_to_mail(record)

    def test_draft_cannot_move_to_superseded(self):
        replacement = self._create_record("Replacement", state="accepted")
        record = self._create_record()
        with self.assertRefused("cannot move from Draft to Superseded"):
            record.with_user(self.manager).write({"state": "superseded", "superseded_by_id": replacement.id})

    def test_draft_cannot_move_to_retired(self):
        record = self._create_record()
        with self.assertRefused("cannot move from Draft to Retired"):
            record.with_user(self.manager).action_retire()

    def test_superseded_cannot_move_back_to_accepted(self):
        record = self._create_superseded()
        with self.assertRefused(SUPERSEDED_READ_ONLY):
            record.with_user(self.manager).write({"state": "accepted", "superseded_by_id": False})

    def test_retired_cannot_move_back_to_accepted(self):
        record = self._create_record(state="retired")
        with self.assertRefused(RETIRED_READ_ONLY):
            record.with_user(self.manager).write({"state": "accepted"})

    def test_accepted_cannot_move_back_to_draft(self):
        record = self._create_record(state="accepted")
        with self.assertRefused("cannot move from Accepted to Draft"):
            record.with_user(self.manager).write({"state": "draft"})

    def test_manager_creates_record_superseded_with_replacement(self):
        replacement = self._create_record("Replacement", user=self.manager, state="accepted")
        record = self._create_record(user=self.manager, state="superseded", superseded_by_id=replacement.id)
        self.assertEqual(record.state, "superseded")
        self.assertEqual(record.superseded_by_id, replacement)

    def test_accepting_dates_the_record_today_unless_the_write_names_a_date(self):
        undated_draft = self._create_record()
        dated_draft = self._create_record(date_accepted="2020-01-31")
        named_date_draft = self._create_record()
        (undated_draft | dated_draft).with_user(self.manager).action_accept()
        today = fields.Date.context_today(undated_draft)
        self.assertEqual((undated_draft.date_accepted, dated_draft.date_accepted), (today, today))
        named_date_draft.with_user(self.manager).write({"state": "accepted", "date_accepted": "2020-01-31"})
        self.assertEqual(named_date_draft.date_accepted, fields.Date.to_date("2020-01-31"))

    def test_date_accepted_editable_on_accepted_records_by_a_manager_only(self):
        draft = self._create_record()
        accepted = self._create_record("Accepted", state="accepted")
        new_record = self.DecisionRecord.with_context(default_project_id=self.project.id)
        for user, record, is_editable in (
            (self.manager, new_record, False),
            (self.manager, accepted, True),
            (self.manager, draft, False),
            (self.user_dev, new_record, False),
            (self.user_dev, accepted, False),
        ):
            with self.subTest(user=user.login, record=record.display_name or "new"):
                record_form = Form(record.with_user(user))
                self.assertEqual(not record_form._get_modifier("date_accepted", "readonly"), is_editable)

    def test_superseded_record_needs_replacement(self):
        with self.assertRefused("names no record that supersedes it"):
            self._create_record(user=self.manager, state="superseded")

    def test_record_cannot_supersede_itself(self):
        record = self._create_record(state="accepted")
        with self.assertRefused("cannot supersede itself"):
            record.with_user(self.manager).write({"state": "superseded", "superseded_by_id": record.id})

    def test_draft_cannot_replace(self):
        draft = self._create_record("Draft replacement")
        record = self._create_record(state="accepted")
        with self.assertRefused("can only be superseded by an Accepted or Superseded record", "is Draft"):
            record.with_user(self.manager).write({"state": "superseded", "superseded_by_id": draft.id})

    def test_replacement_of_another_project_refused(self):
        replacement = self._create_record("Elsewhere", project=self.other_project, state="accepted")
        record = self._create_record(state="accepted")
        with self.assertRefused("can only be superseded by a record of its own project"):
            record.with_user(self.manager).write({"state": "superseded", "superseded_by_id": replacement.id})

    def test_superseded_record_replaces_in_a_chain(self):
        newest = self._create_record("Newest", state="accepted")
        middle = self._create_record("Middle", state="superseded", superseded_by_id=newest.id)
        oldest = self._create_record("Oldest", state="accepted")
        oldest.with_user(self.manager).write({"state": "superseded", "superseded_by_id": middle.id})
        self.assertEqual(oldest.superseded_by_id, middle)

    def test_replacement_lists_the_records_it_supersedes(self):
        replacement = self._create_record("Replacement", state="accepted")
        record = self._create_record(state="accepted")
        record.with_user(self.manager).write({"state": "superseded", "superseded_by_id": replacement.id})
        self.assertEqual(replacement.supersede_ids, record)

    def test_only_superseded_record_names_replacement(self):
        replacement = self._create_record("Replacement", state="accepted")
        record = self._create_record(state="accepted")
        with self.assertRefused("is not Superseded"):
            record.with_user(self.manager).write({"superseded_by_id": replacement.id})
        with self.assertRefused("is not Superseded"):
            record.with_user(self.manager).write({"state": "retired", "superseded_by_id": replacement.id})

    def test_records_cannot_supersede_each_other_in_a_loop(self):
        first = self._create_record("First", state="accepted")
        second = self._create_record("Second", state="accepted")
        first.with_user(self.manager).write({"state": "superseded", "superseded_by_id": second.id})
        with self.assertRefused("in a loop"):
            second.with_user(self.manager).write({"state": "superseded", "superseded_by_id": first.id})

    def test_supersede_wizard_supersedes_record(self):
        replacement = self._create_record("Replacement", state="accepted")
        record = self._create_record(state="accepted")
        action = record.with_user(self.manager).action_supersede()
        Wizard = self.env[action["res_model"]].with_user(self.manager).with_context(action["context"])
        wizard_form = Form(Wizard)
        wizard_form.superseded_by_id = replacement
        wizard_form.save().action_supersede()
        self.assertEqual(record.state, "superseded")
        self.assertEqual(record.superseded_by_id, replacement)

    def test_only_draft_can_be_deleted(self):
        draft = self._create_record(user=self.user_dev)
        draft.with_user(self.user_dev).unlink()
        self.assertFalse(draft.exists())
        for record in (
            self._create_record(state="accepted"),
            self._create_superseded(),
            self._create_record(state="retired"),
        ):
            with self.subTest(state=record.state), self.assertRaises(UserError) as refusal:
                record.with_user(self.manager).unlink()
            self.assertIn("only a Draft decision record can", refusal.exception.args[0])
            with self.subTest(state=record.state, context="uninstall flag"), self.assertRaises(UserError) as refusal:
                record.with_user(self.manager).with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
            self.assertIn("only a Draft decision record can", refusal.exception.args[0])
            with (
                self.subTest(state=record.state, context="uninstall flag in sudo"),
                self.assertRaises(UserError) as refusal,
            ):
                record.with_user(self.manager).sudo().with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
            self.assertIn("only a Draft decision record can", refusal.exception.args[0])

    def test_an_uninstall_deletes_an_accepted_record(self):
        accepted = self._create_record(state="accepted")
        accepted.with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        self.assertFalse(accepted.exists())

    def test_key_of_deleted_draft_never_reissued(self):
        draft = self._create_record(user=self.user_dev)
        self.assertEqual(draft.key, "PROJ-ADR-1")
        draft.with_user(self.user_dev).unlink()
        self.assertEqual(self._create_record(user=self.user_dev).key, "PROJ-ADR-2")


@tagged("post_install", "-at_install")
class TestDecisionRecordForm(TransactionCase):
    def test_the_form_shows_the_chatter(self):
        # Odoo 19 shows a chatter for its own tag: an oe_chatter div shows the follower and message fields as lists.
        arch = etree.fromstring(self.env["project.decision.record"].get_view(view_type="form")["arch"])
        self.assertTrue(arch.xpath("//chatter"))
        self.assertFalse(arch.xpath("//div[hasclass('oe_chatter')]"))
