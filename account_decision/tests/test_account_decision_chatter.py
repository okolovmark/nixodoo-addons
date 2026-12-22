import base64
import re

from lxml import html

from odoo import Command
from odoo.models import MAGIC_COLUMNS
from odoo.tests.common import tagged

from .common import DECIDED_VALUES, AccountDecisionCommon

FIXED_WHEN_DECIDED = {"company_id", "state", "decided_by_id", "date_decided", "date_start"}
BLACK_IMAGE = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
WHITE_IMAGE = "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=="


@tagged("post_install", "-at_install")
class TestAccountDecisionChatter(AccountDecisionCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.editor = cls._create_user("editor", "account.group_account_manager", "project.group_project_user")
        cls.editor.company_ids |= cls.other_company
        cls.task = cls._create_task("Hidden from accounting")
        cls.new_values = {
            "name": "Carriage",
            "company_id": cls.other_company.id,
            "state": "decided",
            "question": "<p>Another question?</p>",
            "current_practice": "<p>Another practice</p>",
            "decision": "<p>Another decision</p>",
            "decided_by_id": cls.adviser.partner_id.id,
            "date_decided": "2026-02-11",
            "date_start": "2026-04-01",
            "account_ids": [Command.set(cls.freight_account.ids)],
            "example_move_id": cls._create_move().id,
            "task_ids": [Command.set(cls.task.ids)],
        }

    def _get_editable_fields(self):
        mail_fields = {*self.env["mail.thread"]._fields, *self.env["mail.activity.mixin"]._fields}
        return {
            name
            for name, field in self.env["account.decision"]._fields.items()
            if field.store and not field.readonly and name not in mail_fields and name not in MAGIC_COLUMNS
        }

    def _write_and_get_messages(self, decision, values):
        self._post_tracking()
        former_messages = decision.message_ids
        decision.with_user(self.editor).write(values)
        self._post_tracking()
        return decision.message_ids - former_messages

    def test_every_editable_field_leaves_a_trace(self):
        editable_fields = self._get_editable_fields()
        self.assertEqual(editable_fields, set(self.new_values), "Give a new value for each editable field")
        for state in ("open", "decided"):
            for field_name in sorted(editable_fields - (FIXED_WHEN_DECIDED if state == "decided" else set())):
                with self.subTest(state=state, field=field_name):
                    decision = self._create_open(state=state, decided_by_id=self.decider.id, **DECIDED_VALUES)
                    values = {field_name: self.new_values[field_name]}
                    message = self._write_and_get_messages(decision, values)
                    self.assertEqual(len(message), 1)
                    self.assertEqual(message.author_id, self.editor.partner_id)
                    label = decision._fields[field_name].string
                    tracked_fields = message.sudo().tracking_value_ids.field.mapped("name")
                    self.assertTrue(tracked_fields == [field_name] or "%s changed<" % label in message.body)
                    self.assertFalse(self._write_and_get_messages(decision, values))

    def _get_sides(self, message):
        """The Before and the After block of a change note."""
        body = message.body
        self.assertEqual([body.count(">%s</" % label) for label in ("Before", "After")], [1, 1])
        before, after = body.split(">Before</")[1].split(">After</")
        return before, after

    def test_text_change_shows_before_and_after_as_written(self):
        for state in ("open", "decided"):
            with self.subTest(state=state):
                decision = self._create_open(
                    state=state,
                    question="<p>Which <strong>account</strong>?</p><p>Kept</p>",
                    decided_by_id=self.decider.id,
                    **DECIDED_VALUES,
                )
                message = self._write_and_get_messages(
                    decision, {"question": "<ul><li>Another <em>one</em>?</li></ul><p>Kept</p>"}
                )
                self.assertIn("Question changed<", message.body)
                before, after = self._get_sides(message)
                self.assertIn("<p>Which <strong>account</strong>?</p><p>Kept</p>", before)
                self.assertIn("<li>Another <em>one</em>?</li>", after)
                self.assertIn("<p>Kept</p>", after)
                for mark in ("@@", "---", "+++", "<pre", "**", "changed by", self.editor.name, "o-mail-quote"):
                    self.assertNotIn(mark, message.body)

    def test_empty_side_of_a_text_change_says_so(self):
        decision = self._create_open()
        before, after = self._get_sides(self._write_and_get_messages(decision, {"decision": "<p>New</p>"}))
        self.assertIn("(empty)", before)
        self.assertIn("<p>New</p>", after)
        before, after = self._get_sides(self._write_and_get_messages(decision, {"decision": "<p><br></p>"}))
        self.assertIn("<p>New</p>", before)
        self.assertIn("(empty)", after)
        self.assertFalse(self._write_and_get_messages(decision, {"decision": False}))

    def test_quoted_text_is_not_folded(self):
        decision = self._create_open(question="<blockquote><p>As the adviser wrote</p></blockquote><p>So?</p>")
        message = self._write_and_get_messages(decision, {"question": "<blockquote>In short</blockquote>"})
        before, after = self._get_sides(message)
        self.assertIn("<p>As the adviser wrote</p>", before)
        self.assertIn("In short", after)
        self.assertNotIn("o-mail-quote", message.body)

    def test_a_signature_line_before_folds_nothing_after(self):
        decision = self._create_open(question="<p>--<br>Adviser</p><p>Tail</p>")
        message = self._write_and_get_messages(decision, {"question": "<p>Plain</p>"})
        _before, after = self._get_sides(message)
        self.assertIn("Plain", after)
        self.assertNotIn("o-mail-quote", after)

    def test_formatting_change_shows_before_and_after(self):
        for former_text, text, shown_part in (
            ("<p>Which account?</p>", '<p style="color:red">Which account?</p>', "color:red"),
            ("<pre>Which account?</pre>", "<pre>Which <s>account</s>?</pre>", "<s>account</s>"),
        ):
            with self.subTest(text=text):
                decision = self._create_open(question=former_text)
                message = self._write_and_get_messages(decision, {"question": text})
                self.assertIn("Question changed<", message.body)
                before, after = self._get_sides(message)
                self.assertIn(former_text, before)
                self.assertNotIn(shown_part, before)
                self.assertIn(shown_part, after)
                self.assertFalse(self._write_and_get_messages(decision, {"question": text}))

    def test_swapped_pasted_image_shows_both_images(self):
        text = '<p>As shown: <img src="data:image/gif;base64,%s"></p>'
        decision = self._create_open(question=text % BLACK_IMAGE)
        message = self._write_and_get_messages(decision, {"question": text % WHITE_IMAGE})
        for side, image in zip(self._get_sides(message), (BLACK_IMAGE, WHITE_IMAGE), strict=True):
            attachment_ids = [int(found_id) for found_id in re.findall(r"/web/image/(\d+)", side)]
            attachment = self.env["ir.attachment"].browse(attachment_ids)
            self.assertEqual(attachment.mapped("raw"), [base64.b64decode(image)])

    def test_hostile_html_neither_reaches_the_note_nor_breaks_its_blocks(self):
        hostile_text = (
            "</div></div></p><script>alert(1)</script>"
            '<p onclick="alert(2)">%s start</p></div></blockquote></div><p>%s end</p></div>'
        )
        decision = self._create_open()
        self.env.flush_all()
        self.env.cr.execute(
            "UPDATE account_decision SET question = %s WHERE id = %s",
            [hostile_text % ("Former", "Former"), decision.id],
        )
        decision.invalidate_recordset()
        message = self._write_and_get_messages(decision, {"question": hostile_text % ("New", "New")})
        for hostile_part in ("script", "onclick", "alert("):
            self.assertNotIn(hostile_part, message.body)
        note = html.fragment_fromstring(message.body, create_parent="section")
        self.assertEqual([element.tag for element in note], ["p", "div", "div", "div", "div"])
        self.assertEqual(
            [" ".join(element.text_content().split()) for element in note],
            ["Question changed", "Before", "Former startFormer end", "After", "New startNew end"],
        )

    def test_accounts_change_shows_before_and_after(self):
        self.freight_account.name = "Freight <b>& Co</b>"
        for state in ("open", "decided"):
            with self.subTest(state=state):
                decision = self._create_open(
                    state=state, decided_by_id=self.decider.id, account_ids=self.goods_account.ids, **DECIDED_VALUES
                )
                both_accounts = self.goods_account | self.freight_account
                message = self._write_and_get_messages(decision, {"account_ids": [Command.set(both_accounts.ids)]})
                self.assertIn("Accounts changed<", message.body)
                before, after = self._get_sides(message)
                self.assertIn("<li>ZG100 Goods</li>", before)
                self.assertNotIn("ZF100", before)
                self.assertIn("<li>ZF100 Freight &lt;b&gt;&amp; Co&lt;/b&gt;</li><li>ZG100 Goods</li>", after)
                message = self._write_and_get_messages(decision, {"account_ids": [Command.clear()]})
                self.assertIn("(empty)", self._get_sides(message)[1])

    def test_changes_are_noted_when_the_caller_turns_tracking_off(self):
        for key in ("tracking_disable", "mail_notrack"):
            with self.subTest(key=key):
                decision = self._create_decided().with_context(**{key: True})
                messages = self._write_and_get_messages(decision, {"name": "Carriage", "decision": "<p>Other</p>"})
                self.assertEqual(messages.sudo().tracking_value_ids.field.mapped("name"), ["name"])
                self.assertEqual(len(self._get_change_notes(decision)), 1)

    def test_an_import_leaves_a_trace(self):
        decision = self._create_decided()
        self._post_tracking()
        former_messages = decision.message_ids
        wizard = (
            self.env["base_import.import"]
            .with_user(self.editor)
            .create(
                {
                    "res_model": "account.decision",
                    "file": b"Database ID,Title\n%d,Imported title\n" % decision.id,
                    "file_type": "text/csv",
                }
            )
        )
        result = wizard.with_context(tracking_disable=True).execute_import(
            [".id", "name"], ["Database ID", "Title"], {"quoting": '"', "separator": ",", "has_headers": True}
        )
        self.assertEqual((result["messages"], result["ids"]), ([], decision.ids))
        self._post_tracking()
        self.assertEqual(decision.name, "Imported title")
        message = decision.message_ids - former_messages
        self.assertEqual(message.sudo().tracking_value_ids.field.name, "name")
        self.assertEqual(message.author_id, self.editor.partner_id)

    def test_task_change_names_no_task(self):
        decision = self._create_decided()
        for command in (Command.link(self.task.id), Command.unlink(self.task.id)):
            message = self._write_and_get_messages(decision, {"task_ids": [command]})
            self.assertIn("Tasks changed<", message.body)
            for hidden_part in (self.task.name, self.task.project_id.name):
                self.assertNotIn(hidden_part, message.body)

    def test_creation_posts_no_change_note(self):
        for values in ({}, {"state": "decided", "decided_by_id": self.decider.id, **DECIDED_VALUES}):
            decision = self._create_open(
                user=self.editor, account_ids=self.freight_account.ids, task_ids=self.task.ids, **values
            )
            self._post_tracking()
            self.assertFalse(decision.message_ids.filtered(lambda message: " changed<" in message.body))
            self.assertFalse(decision.message_ids.sudo().tracking_value_ids)
