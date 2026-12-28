from odoo import Command
from odoo.exceptions import AccessError
from odoo.tests import Form, tagged

from odoo.addons.project_ai_driven.tests.member_access_common import PROJECT_USER, MemberAccessCommon

EDITABLE_FIELD_NAMES = ("name", "body", "amends_ids", "task_ids", "module_ids")


@tagged("post_install", "-at_install")
class TestDecisionRecordMemberAccess(MemberAccessCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # Under test_enable a project gets no key of its own.
        cls.standard_project.key = "MASTD"
        cls.public_project.key = "MAPUB"
        cls.private_project.key = "MAPRIV"
        cls.contributor_b = cls._create_user("contributor_b", PROJECT_USER)
        cls.public_project.member_ids = [Command.create({"user_id": cls.contributor_b.id, "role": "contributor"})]
        cls.DecisionRecord = cls.env["project.decision.record"]

    def _create_record(self, project, user=None, **values):
        DecisionRecord = self.DecisionRecord.with_user(user) if user else self.DecisionRecord
        return DecisionRecord.create({"name": "Decision", "project_id": project.id, **values})

    def _notified_partners(self, record, followers):
        record.message_subscribe(followers.ids)
        message = record.message_post(body="Decided", message_type="comment", subtype_xmlid="mail.mt_comment")
        return self.env["mail.notification"].search([("mail_message_id", "=", message.id)]).res_partner_id

    def _get_body_notes(self, record):
        note_subtype = self.env.ref("mail.mt_note")
        return record.message_ids.filtered(
            lambda message: message.subtype_id == note_subtype and "<pre>" in message.body
        )

    def test_reader_reads_but_cannot_create_or_edit_a_draft(self):
        record = self._create_record(self.public_project, self.contributor)
        self.assertEqual(record.with_user(self.reader).read(["name"])[0]["name"], "Decision")
        self.assertEqual(
            self._allowed_matrix(record, self.reader, ("read", "write", "create", "unlink")),
            {self.reader.login: (True, False, False, False)},
        )
        with self.assertRaises(AccessError):
            self._create_record(self.public_project, self.reader)
        with self.assertRaises(AccessError):
            record.with_user(self.reader).write({"name": "Changed"})

    def test_draft_is_editable_by_its_author_editors_and_project_administrators(self):
        record = self._create_record(self.public_project, self.contributor)
        self.assertNotIn(self.manager, self.public_project.member_user_ids)
        for user, is_editable in (
            (self.reader, False),
            (self.contributor_b, False),
            (self.contributor, True),
            (self.editor, True),
            (self.admin, True),
            (self.manager, True),
        ):
            with self.subTest(user=user.login):
                self.assertEqual(record.with_user(user).is_editable, is_editable)

    def test_new_record_with_a_draft_origin_is_editable_as_the_draft(self):
        draft = self._create_record(self.public_project, self.contributor)
        for user, is_editable in ((self.reader, False), (self.contributor, True)):
            with self.subTest(user=user.login):
                self.assertEqual(self.DecisionRecord.with_user(user).new(origin=draft).is_editable, is_editable)

    def test_form_fields_of_a_draft_are_readonly_to_a_reader(self):
        for project in (self.public_project, self.private_project):
            draft = self._create_record(project, self.contributor)
            for user, is_readonly in ((self.reader, True), (self.contributor, False)):
                record_form = Form(draft.with_user(user))
                for field_name in EDITABLE_FIELD_NAMES:
                    with self.subTest(project=project.name, user=user.login, field=field_name):
                        self.assertEqual(bool(record_form._get_modifier(field_name, "readonly")), is_readonly)

    def test_new_record_is_editable_by_who_may_create_it(self):
        for project, user, is_editable in (
            (self.public_project, self.reader, False),
            (self.private_project, self.reader, False),
            (self.public_project, self.contributor, True),
            (self.private_project, self.contributor, True),
            (self.standard_project, self.reader, True),
        ):
            with self.subTest(project=project.name, user=user.login):
                self.assertEqual(project.with_user(user)._may_create_decision_records(), is_editable)
                new_record = self.DecisionRecord.with_user(user).new({"project_id": project.id, "state": "draft"})
                self.assertEqual(new_record.is_editable, is_editable)

    def test_contributor_creates_and_edits_own_draft(self):
        record = self._create_record(self.public_project, self.contributor)
        record.with_user(self.contributor).write({"name": "Own draft", "body": "<p>Own text</p>"})
        self.assertEqual((record.name, record.body_markdown), ("Own draft", "Own text"))

    def test_contributor_cannot_change_another_contributors_draft(self):
        record = self._create_record(self.public_project, self.contributor)
        self.assertEqual(
            self._allowed_matrix(record, self.contributor_b, ("write", "unlink")),
            {self.contributor_b.login: (False, False)},
        )
        with self.assertRaises(AccessError):
            record.with_user(self.contributor_b).write({"name": "Changed"})
        with self.assertRaises(AccessError):
            record.with_user(self.contributor_b).unlink()

    def test_contributor_cannot_accept_nor_edit_accepted(self):
        record = self._create_record(self.public_project, self.contributor)
        self.assertFalse(record.with_user(self.contributor).is_manageable)
        with self.assertRaises(AccessError):
            record.with_user(self.contributor).action_accept()
        record.with_user(self.editor).action_accept()
        self.assertEqual(record.state, "accepted")
        with self.assertRaises(AccessError):
            record.with_user(self.contributor).write({"name": "Changed"})

    def test_refused_create_says_why_and_draws_no_number(self):
        self._create_record(self.public_project, self.contributor)
        with self.assertRefused(AccessError, "Only a Contributor, Editor or Admin of the project Public can create"):
            self._create_record(self.public_project, self.reader)
        self.assertEqual(self._create_record(self.public_project, self.contributor).key, "MAPUB-ADR-2")

    def test_private_contributor_creates_and_edits_own_draft(self):
        record = self._create_record(self.private_project, self.contributor)
        record.with_user(self.contributor).write({"name": "Own private draft"})
        self.assertEqual(record.name, "Own private draft")

    def test_private_author_lowered_to_reader_changes_no_draft(self):
        record = self._create_record(self.private_project, self.contributor)
        contributor_row = self.private_project.member_ids.filtered(lambda member: member.user_id == self.contributor)
        contributor_row.role = "reader"
        with self.assertRaises(AccessError):
            record.with_user(self.contributor).write({"name": "Changed as a Reader"})
        with self.assertRaises(AccessError):
            record.with_user(self.contributor).unlink()
        contributor_row.role = "contributor"
        record.with_user(self.contributor).write({"name": "Changed as a Contributor"})
        self.assertEqual(record.name, "Changed as a Contributor")

    def test_public_author_without_a_role_changes_no_draft(self):
        record = self._create_record(self.standard_project, self.outsider)
        self.standard_project.write(
            {"access_mode": "public", "member_ids": [Command.create({"user_id": self.admin.id, "role": "admin"})]}
        )
        self.assertEqual(record.with_user(self.outsider).read(["name"])[0]["name"], "Decision")
        with self.assertRaises(AccessError):
            record.with_user(self.outsider).write({"name": "Changed"})

    def test_private_editor_creates_and_changes_another_users_draft(self):
        self.assertEqual(self._create_record(self.private_project, self.editor).key, "MAPRIV-ADR-1")
        record = self._create_record(self.private_project, self.contributor)
        record.with_user(self.editor).write({"name": "Edited by an Editor"})
        self.assertEqual(record.name, "Edited by an Editor")
        record.with_user(self.editor).unlink()
        self.assertFalse(record.exists())

    def test_project_manager_and_settings_admin_change_any_draft_and_accept(self):
        for user in (self.manager, self.sysadmin):
            with self.subTest(user=user.login):
                self.assertNotIn(user, (self.public_project | self.private_project).member_user_ids)
                for project in (self.public_project, self.private_project):
                    self.assertEqual(self._create_record(project, user).create_uid, user)
                draft = self._create_record(self.public_project, self.contributor)
                accepted = self._create_record(self.public_project, self.contributor)
                draft.with_user(user).write({"name": "Edited without a role"})
                self.assertEqual(draft.name, "Edited without a role")
                draft.with_user(user).unlink()
                self.assertFalse(draft.exists())
                accepted.with_user(user).action_accept()
                self.assertEqual(accepted.state, "accepted")

    def test_editor_and_admin_edit_drafts_accept_and_edit_accepted(self):
        for user in (self.editor, self.admin):
            with self.subTest(role=user.login):
                record = self._create_record(self.public_project, self.contributor, body="<p>Old text</p>")
                as_user = record.with_user(user)
                self.assertTrue(as_user.is_manageable)
                as_user.write({"name": "Edited draft"})
                as_user.action_accept()
                as_user.write({"body": "<p>New text</p>"})
                note = self._get_body_notes(record)
                self.assertEqual(len(note), 1)
                for expected_part in (user.name, "-Old text", "+New text"):
                    self.assertIn(expected_part, note.body)

    def test_contributor_deletes_own_draft(self):
        record = self._create_record(self.public_project, self.contributor)
        record.with_user(self.contributor).unlink()
        self.assertFalse(record.exists())

    def test_non_member_reads_nothing_of_a_private_project(self):
        record = self._create_record(self.private_project, self.contributor)
        self.assertFalse(self._allowed(record, self.outsider, "read"))
        self.assertFalse(self.DecisionRecord.with_user(self.outsider).search([("id", "=", record.id)]))
        with self.assertRaises(AccessError):
            record.with_user(self.outsider).read(["name"])

    def test_standard_project_user_edits_another_users_draft(self):
        self.standard_project.member_ids = [Command.create({"user_id": self.editor.id, "role": "editor"})]
        self.assertIn(self.editor, self.standard_project.editor_user_ids)
        record = self._create_record(self.standard_project, self.outsider)
        record.with_user(self.reader).write({"name": "Edited by another project user"})
        self.assertEqual(record.name, "Edited by another project user")
        self.assertFalse(record.with_user(self.editor).is_manageable, "an Editor manages nothing in a Standard project")

    def test_private_record_notifies_only_its_readers(self):
        # one notified and one skipped follower for each notification type, Inbox and Email
        (self.manager | self.outsider).notification_type = "inbox"
        followers = (self.reader | self.outsider | self.manager | self.portal).partner_id
        notified = self._notified_partners(self._create_record(self.private_project), followers)
        self.assertEqual(notified, (self.reader | self.manager).partner_id)

    def test_standard_record_notifies_every_follower(self):
        followers = (self.outsider | self.portal).partner_id
        self.assertEqual(self._notified_partners(self._create_record(self.standard_project), followers), followers)
