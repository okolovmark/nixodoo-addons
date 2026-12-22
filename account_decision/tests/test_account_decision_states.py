import re
from unittest.mock import patch

from lxml import etree
from psycopg2 import IntegrityError

from odoo import Command, fields
from odoo.exceptions import AccessError, UserError
from odoo.tests.common import Form, tagged
from odoo.tools import file_open, mute_logger
from odoo.tools.safe_eval import safe_eval

from odoo.addons.base.models.ir_model import MODULE_UNINSTALL_FLAG

from .common import DECIDED_VALUES, AccountDecisionCommon

EMPTY_HTML = "<p><br></p>"
BY_HAND = "cannot be changed by hand"


@tagged("post_install", "-at_install")
class TestAccountDecisionStates(AccountDecisionCommon):
    def _get_number(self, decision):
        return int(re.search(r"\d+$", decision.key).group())

    def test_keys_come_from_one_sequence_over_the_companies(self):
        # a sequence of a company, which next_by_code would prefer
        self.env["ir.sequence"].create(
            {"name": "Of a company", "code": "account.decision", "prefix": "WRONG-", "company_id": self.company.id}
        )
        first = self._create_open()
        second = self._create_open(user=self.foreign_accountant, company_id=self.other_company.id)
        self.assertEqual(self._get_number(second), self._get_number(first) + 1)
        self.assertEqual(first.display_name, "%s - Freight" % first.key)
        self.assertEqual(self.Decision.name_search(first.key)[0][0], first.id)

    def test_shipped_keys_start_with_acd(self):
        with file_open("account_decision/data/ir_sequence_data.xml", "rb") as data_file:
            data = etree.parse(data_file)
        prefixes = data.xpath("//record[@id='sequence_account_decision']/field[@name='prefix']/text()")
        self.assertEqual(prefixes, ["ACD-"])

    def test_key_is_never_chosen_changed_or_given_again(self):
        decision = self._create_open()
        with self.assertRefused("cannot be chosen"):
            self._create_open(key="ACD-0")
        with self.assertRefused("cannot be changed"):
            decision.with_user(self.adviser).write({"key": "ACD-0"})
        with self.assertRefused("cannot be changed"):
            decision.write({"key": False})
        from_default = self.Decision.with_context(default_key="ACD-0").create(
            {"name": "Default", "question": "<p>Q</p>", "current_practice": "<p>P</p>"}
        )
        self.assertEqual(self._get_number(from_default), self._get_number(decision) + 1)
        number = self._get_number(from_default)
        from_default.unlink()
        self.assertEqual(self._get_number(self._create_open()), number + 1)

    def test_open_question_names_every_missing_text(self):
        with self.assertRefused("Question", "Current Practice"):
            self._create_open(user=self.accountant, question=EMPTY_HTML, current_practice=False)
        decision = self._create_open()
        with self.assertRefused("Current Practice") as refusal:
            decision.with_user(self.accountant).write({"current_practice": EMPTY_HTML})
        self.assertNotIn("Question,", refusal.exception.args[0])

    def test_deciding_names_every_missing_field(self):
        decision = self._create_open(decision=EMPTY_HTML)
        with self.assertRefused("Decision,", "Decided by", "Decision Date", "Start Date"):
            decision.with_user(self.adviser).action_decide()
        self.assertEqual(decision.state, "open")
        decision.write({"decision": "<p>Yes</p>", "date_start": "2026-03-01"})
        with self.assertRefused("Decided by, Decision Date.") as refusal:
            decision.with_user(self.adviser).action_decide()
        self.assertNotIn("Start Date", refusal.exception.args[0])
        with self.assertRefused("Decision,", "Start Date"):
            self._create_open(user=self.adviser, state="decided")

    def test_adviser_creates_a_decided_decision_at_once(self):
        decision = self._create_decided(user=self.adviser, question=False, current_practice=False)
        self.assertEqual((decision.state, decision.decided_by_id), ("decided", self.decider))

    def test_already_decided_is_created_decided(self):
        texts = {"name": "Filed", "company_id": self.company.id}
        values = {**texts, "decided_by_id": self.decider.id, **DECIDED_VALUES}
        as_adviser = self.Decision.with_user(self.adviser)
        for flag_values in ({"is_already_decided": True}, {"is_already_decided": True, "state": "open"}):
            with self.subTest(values=flag_values):
                self.assertEqual(as_adviser.create({**values, **flag_values}).state, "decided")
        self.assertEqual(as_adviser.with_context(default_is_already_decided=True).create(values).state, "decided")
        question = {"question": "<p>Q</p>", "current_practice": "<p>P</p>"}
        self.assertEqual(as_adviser.create({**values, **question, "is_already_decided": False}).state, "open")
        header = ["name", "company_id/.id", "decision", "decided_by_id/.id", "date_decided", "date_start"]
        row = [
            "Imported",
            str(self.company.id),
            DECIDED_VALUES["decision"],
            str(self.decider.id),
            DECIDED_VALUES["date_decided"],
            DECIDED_VALUES["date_start"],
        ]
        result = as_adviser.load([*header, "is_already_decided"], [[*row, "1"]])
        self.assertFalse(result["messages"])
        self.assertEqual(self.Decision.browse(result["ids"]).state, "decided")
        with self.assertRefused("Decision,", "Start Date"):
            as_adviser.create({**texts, "is_already_decided": True})
        with self.assertRefused("use Replace on the older decision"):
            as_adviser.create({**values, "is_already_decided": True, "state": "replaced"})
        with self.assertRefused("Only an Adviser", exception=AccessError):
            self.Decision.with_user(self.accountant).create({**texts, **question, "is_already_decided": True})

    def test_already_decided_does_not_decide_a_saved_question(self):
        decision = self._create_open(decided_by_id=self.decider.id, **DECIDED_VALUES)
        as_adviser = decision.with_user(self.adviser)
        for values in ({"is_already_decided": True}, {"is_already_decided": True, "state": "open"}):
            with self.subTest(values=values), self.assertRefused(decision.display_name, "Use Decide"):
                as_adviser.write(values)
        result = as_adviser.load([".id", "name", "is_already_decided"], [[str(decision.id), "Imported", "1"]])
        self.assertFalse(result["ids"])
        self.assertIn("Use Decide", result["messages"][0]["message"])
        as_adviser.write({"is_already_decided": False, "name": "Still open"})
        self.assertEqual((decision.state, decision.name), ("open", "Still open"))
        as_adviser.write({"is_already_decided": True, "state": "decided"})
        self.assertEqual(decision.state, "decided")
        for flag in (True, False):
            as_adviser.write({"is_already_decided": flag, "name": "Flag %s" % flag})
            self.assertEqual((decision.state, decision.name), ("decided", "Flag %s" % flag))

    def test_form_saves_a_saved_decision_in_each_state(self):
        for decision in (self._create_open(), self._create_decided()):
            with self.subTest(state=decision.state):
                former_state = decision.state
                with Form(decision.with_user(self.adviser)) as decision_form:
                    decision_form.name = "Renamed"
                self.assertEqual((decision.name, decision.state), ("Renamed", former_state))

    def test_decision_is_not_created_replaced(self):
        other = self._create_decided("Other")
        for values in (
            {"state": "replaced"},
            {"state": "replaced", "replaced_by_id": other.id, "date_end": "2026-12-31"},
            {"replaced_by_id": other.id},
            {"date_end": "2026-12-31"},
            {"replaces_ids": [Command.link(other.id)]},
        ):
            with self.subTest(values=values), self.assertRefused("use Replace on the older decision"):
                self._create_decided(user=self.adviser, **values)
            defaults = {"default_%s" % field_name: value for field_name, value in values.items()}
            as_adviser = self.Decision.with_user(self.adviser).with_context(**defaults)
            with self.subTest(defaults=defaults), self.assertRefused("use Replace on the older decision"):
                as_adviser.create({"name": "Default", "question": "<p>Q</p>", "current_practice": "<p>P</p>"})
        self.assertEqual(other.state, "decided")

    def test_decided_texts_and_links_can_be_corrected(self):
        decision = self._create_decided()
        task = self._create_task()
        move = self._create_move()
        decision.with_user(self.adviser).write(
            {
                "name": "Corrected",
                "account_ids": [Command.set(self.freight_account.ids)],
                "example_move_id": move.id,
            }
        )
        decision.write({"task_ids": [Command.link(task.id)]})
        self.assertEqual(
            (decision.name, decision.account_ids, decision.example_move_id, decision.task_ids),
            ("Corrected", self.freight_account, move, task),
        )
        with self.assertRefused("without: Decision."):
            decision.with_user(self.adviser).write({"decision": EMPTY_HTML})

    def test_decided_text_change_posts_a_note_per_text(self):
        decision = self._create_decided(decision="<p>Kept line</p><p>Old line</p>")
        decision.with_user(self.adviser).write(
            {"decision": "<p>Kept line</p><p>New line</p>", "question": "<p>Which account now?</p>"}
        )
        question_note, decision_note = self._get_change_notes(decision)
        self.assertEqual(decision_note.author_id, self.adviser.partner_id)
        self.assertIn("Question changed<", question_note.body)
        for part in ("Decision changed<", "<p>Kept line</p><p>Old line</p>", "<p>Kept line</p><p>New line</p>"):
            self.assertIn(part, decision_note.body)
        decision.with_user(self.adviser).write({"decision": "<p><span>Kept line</span></p><p>New line</p>"})
        *_former_notes, formatting_note = self._get_change_notes(decision)
        for part in ("Decision changed<", "<p>Kept line</p><p>New line</p>", "<p><span>Kept line</span></p>"):
            self.assertIn(part, formatting_note.body)
        self.assertEqual(len(self._get_change_notes(decision)), 3)

    def test_decided_fields_are_locked(self):
        decision = self._create_decided()
        for field_name, value in {
            "company_id": self.other_company.id,
            "decided_by_id": self.adviser.partner_id.id,
            "date_decided": "2026-02-11",
            "date_start": False,
        }.items():
            for user in (self.adviser, self.env.user):
                with (
                    self.subTest(field=field_name, user=user.login),
                    self.assertRefused("can no longer be changed", decision._fields[field_name].string),
                ):
                    decision.with_user(user).write({field_name: value})
        # an import sends the unchanged values too
        decision.with_user(self.adviser).write(
            {"key": decision.key, "company_id": self.company.id, "date_start": "2026-03-01", "name": "Imported"}
        )
        self.assertEqual(decision.name, "Imported")

    def test_replace_fields_are_never_written_by_hand(self):
        other = self._create_decided("Other")
        for decision in (self._create_open(), self._create_decided()):
            for values in (
                {"date_end": "2026-12-31"},
                {"replaced_by_id": other.id},
                {"replaces_ids": [Command.link(other.id)]},
            ):
                with self.subTest(state=decision.state, values=values), self.assertRefused(BY_HAND):
                    decision.with_user(self.adviser).write(values)
        self.assertFalse(other.replaced_by_id)

    def test_states_move_forward_only(self):
        open_question, decided = self._create_open(), self._create_decided()
        for decision in (open_question, decided):
            with self.subTest(state=decision.state), self.assertRefused("cannot be set to Replaced by hand"):
                decision.with_user(self.adviser).write({"state": "replaced"})
        with self.assertRefused("cannot go back"):
            decided.with_user(self.adviser).write({"state": "open"})
        for decision in (open_question, decided):
            with self.subTest(state=decision.state), self.assertRefused("cannot be empty") as refusal:
                decision.with_user(self.adviser).write({"state": False})
            self.assertNotIn("cannot go back", refusal.exception.args[0])
        with self.assertRefused("cannot be empty"):
            self._create_open(user=self.adviser, state=False)

    def test_replacing_ends_the_old_decision_the_day_before(self):
        decision = self._create_decided("Old", date_start="2026-03-01")
        replacement = self._create_decided("New", date_start="2027-01-01")
        action = decision.with_user(self.adviser).action_replace()
        wizard_form = Form(self.env[action["res_model"]].with_user(self.adviser).with_context(**action["context"]))
        wizard_form.replacement_id = replacement
        self.assertEqual(wizard_form.date_end, fields.Date.to_date("2026-12-31"))
        wizard_form.save().action_replace()
        self.assertEqual(
            (decision.state, decision.replaced_by_id, decision.date_end),
            ("replaced", replacement, fields.Date.to_date("2026-12-31")),
        )
        self.assertEqual((replacement.state, replacement.replaces_ids), ("decided", decision))

    def test_replace_wizard_offers_only_what_can_replace(self):
        decision = self._create_decided()
        offered = self._create_decided("Offered")
        self._create_open("Open")
        self._create_decided("Foreign", company_id=self.other_company.id)
        replaced, replacement = self._create_replaced()
        domain = safe_eval(
            self.env["account.decision.replace"]._fields["replacement_id"].domain,
            {"company_id": self.company.id, "decision_id": decision.id},
        )
        self.assertEqual(self.Decision.search(domain), offered | replacement)
        self.assertNotIn(replaced, self.Decision.search(domain))

    def test_unfit_replacement_is_refused(self):
        decision = self._create_decided()
        replaced, _replacement = self._create_replaced()
        foreign = self._create_decided("Foreign", company_id=self.other_company.id)
        for replacement, message in (
            (decision, "cannot replace itself"),
            (self._create_open("Open"), "only be replaced by a Decided decision"),
            (replaced, "only be replaced by a Decided decision"),
            (foreign, "a decision of its own company, Decision Company"),
        ):
            with self.subTest(message=message), self.assertRefused(message):
                decision.with_user(self.adviser)._replace_with(replacement.with_user(self.adviser))
        for unfit, has_hint in ((self._create_open("Open"), True), (replaced, False)):
            with self.subTest(state=unfit.state):
                with self.assertRefused("cannot be replaced: only a Decided decision can") as refusal:
                    self._replace(unfit, decision)
                self.assertEqual("Decide it first" in refusal.exception.args[0], has_hint)
                with self.assertRefused("only be replaced by a Decided decision") as refusal:
                    decision.with_user(self.adviser)._replace_with(unfit)
                self.assertEqual("Decide it first" in refusal.exception.args[0], has_hint)
        self.assertEqual(decision.state, "decided")

    def test_replacing_reads_the_states_anew(self):
        decision, replacement = self._create_decided("Old"), self._create_decided("New")
        for changed, message in (
            (decision, "this one is already Replaced"),
            (replacement, "only be replaced by a Decided decision"),
        ):
            with self.subTest(changed=changed.name), self.assertRefused(message):
                self.env.flush_all()
                self.assertEqual(changed.state, "decided")
                self.env.cr.execute("UPDATE account_decision SET state = 'replaced' WHERE id = %s", changed.ids)
                decision._replace_with(replacement)

    def test_replacing_locks_both_chains_in_id_order(self):
        replacement, older_replacement, decision, older_decision = [
            self._create_decided(name) for name in ("New", "Older new", "Old", "Older old")
        ]
        self._replace(older_decision, decision)
        self._replace(older_replacement, replacement)
        Cursor = type(self.env.cr)
        core_execute = Cursor.execute
        locks = []

        def execute(cursor, query, params=None, log_exceptions=True):
            result = core_execute(cursor, query, params, log_exceptions)
            if "account_decision" in str(query) and "FOR UPDATE" in str(query):
                locks.append((str(query), [row[0] for row in cursor._obj.fetchall()]))
            return result

        with patch.object(Cursor, "execute", execute):
            decision.with_user(self.adviser)._replace_with(replacement.with_user(self.adviser))
        self.assertEqual(len(locks), 1)
        query, locked_ids = locks[0]
        self.assertIn("ORDER BY id FOR UPDATE", query)
        self.assertEqual(locked_ids, (replacement | older_replacement | decision | older_decision).ids)

    def test_replaced_decision_is_locked_but_open_to_mail(self):
        decision, replacement = self._create_replaced()
        for values in (
            {"name": "Changed"},
            {"decision": "<p>Changed</p>"},
            {"account_ids": [Command.clear()]},
            {"task_ids": [Command.clear()]},
            {"state": "decided"},
            {"date_end": "2027-12-31"},
            {"replaced_by_id": False},
        ):
            for user in (self.adviser, self.env.user):
                if user == self.adviser and "task_ids" in values:
                    continue
                with self.subTest(values=values, user=user.login), self.assertRefused("can no longer be changed"):
                    decision.with_user(user).write(values)
        with self.assertRefused(BY_HAND):
            replacement.with_user(self.adviser).write({"replaces_ids": [Command.clear()]})
        as_billing = decision.with_user(self.billing)
        as_billing.message_post(body="Still open to notes", attachments=[("note.txt", b"note")])
        as_billing.message_subscribe(partner_ids=self.billing.partner_id.ids)
        decision.with_user(self.accountant).activity_schedule(
            "mail.mail_activity_data_todo", user_id=self.accountant.id
        )
        self.assertIn(self.billing.partner_id, decision.message_partner_ids)
        self.assertTrue(decision.activity_ids)

    def test_copy_is_an_open_question(self):
        for decision in (self._create_decided(account_ids=self.freight_account.ids), self._create_replaced()[0]):
            with self.subTest(state=decision.state):
                copy = decision.with_user(self.accountant).copy()
                self.assertEqual((copy.state, copy.question), ("open", decision.question))
                self.assertNotEqual(copy.key, decision.key)
                self.assertFalse(
                    copy.decision
                    or copy.decided_by_id
                    or copy.date_decided
                    or copy.date_start
                    or copy.date_end
                    or copy.replaced_by_id
                )

    def test_copy_without_question_and_practice_is_refused(self):
        decision = self._create_decided(question=EMPTY_HTML, current_practice=False)
        with self.assertRefused("cannot be duplicated", "Question, Current Practice", "new", exception=UserError):
            decision.with_user(self.adviser).copy()
        copy = decision.with_user(self.adviser).copy({"question": "<p>Q</p>", "current_practice": "<p>P</p>"})
        self.assertEqual(copy.state, "open")

    def test_example_entry_cannot_be_deleted(self):
        move = self._create_move()
        decision = self._create_decided(example_move_id=move.id)
        with self.assertRaises(IntegrityError), mute_logger("odoo.sql_db"), self.env.cr.savepoint():
            move.unlink()
        self.env.invalidate_all()
        self.assertEqual(decision.example_move_id, move)

    def test_import_follows_the_rules(self):
        header = ["name", "company_id/.id", "question", "current_practice", "state"]
        row = ["Imported", str(self.company.id), "<p>Which?</p>", "<p>None</p>", "open"]
        result = self.Decision.with_user(self.accountant).load(header, [row])
        self.assertEqual(self.Decision.browse(result["ids"]).state, "open")
        for user, state, message in (
            (self.accountant, "decided", "Only an Adviser"),
            (self.adviser, "replaced", "cannot be Replaced"),
        ):
            with self.subTest(state=state):
                result = self.Decision.with_user(user).load(header, [[*row[:-1], state]])
                self.assertFalse(result["ids"])
                self.assertIn(message, result["messages"][0]["message"])

    def test_decided_and_replaced_decisions_are_never_deleted(self):
        for decision in (self._create_decided(), self._create_replaced()[0]):
            for caller in (
                decision.with_user(self.adviser),
                decision.with_user(self.adviser).with_context(**{MODULE_UNINSTALL_FLAG: True}),
                decision.with_user(self.adviser).sudo().with_context(**{MODULE_UNINSTALL_FLAG: True}),
            ):
                with (
                    self.subTest(state=decision.state),
                    self.assertRefused("only an open question can", exception=UserError),
                ):
                    caller.unlink()

    def test_an_uninstall_deletes_a_decided_decision(self):
        decision = self._create_decided()
        decision.with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        self.assertFalse(decision.exists())

    def test_scalar_changes_are_tracked(self):
        decision = self._create_open(decided_by_id=self.decider.id, **DECIDED_VALUES)
        self.env.flush_all()
        self.env.cr.precommit.run()
        decision.with_user(self.adviser).write({"state": "decided", "date_start": "2026-04-01"})
        self.env.flush_all()
        self.env.cr.precommit.run()
        tracked_fields = decision.message_ids.sudo().tracking_value_ids.field.mapped("name")
        self.assertIn("state", tracked_fields)
        self.assertIn("date_start", tracked_fields)
