from odoo import Command
from odoo.exceptions import AccessError, UserError
from odoo.tests.common import tagged

from .common import DECIDED_VALUES, AccountDecisionCommon

ADVISER_ONLY = "Only an Adviser (Billing Administrator)"


@tagged("post_install", "-at_install")
class TestAccountDecisionAccess(AccountDecisionCommon):
    def test_accountant_creates_and_edits_open_questions(self):
        decision = self._create_open(user=self.accountant)
        self.assertEqual((decision.state, decision.create_uid), ("open", self.accountant))
        decision.with_user(self.accountant).write(
            {"name": "Renamed", "question": "<p>Other?</p>", "account_ids": [Command.link(self.freight_account.id)]}
        )
        self.assertEqual((decision.name, decision.account_ids), ("Renamed", self.freight_account))

    def test_accountant_cannot_record_what_was_decided(self):
        decision = self._create_open()
        for field_name, value in {**DECIDED_VALUES, "decided_by_id": self.decider.id}.items():
            with self.subTest(field=field_name, call="write"), self.assertRefused(ADVISER_ONLY, exception=AccessError):
                decision.with_user(self.accountant).write({field_name: value})
            with self.subTest(field=field_name, call="create"), self.assertRefused(ADVISER_ONLY, exception=AccessError):
                self._create_open(user=self.accountant, **{field_name: value})

    def test_accountant_cannot_decide(self):
        decision = self._create_open(decided_by_id=self.decider.id, **DECIDED_VALUES)
        with self.assertRefused(ADVISER_ONLY, exception=AccessError):
            decision.with_user(self.accountant).action_decide()
        with self.assertRefused(ADVISER_ONLY, exception=AccessError):
            self._create_decided(user=self.accountant)
        with self.assertRefused(ADVISER_ONLY, exception=AccessError):
            self.Decision.with_user(self.accountant).with_context(default_state="decided").create({"name": "Default"})

    def test_accountant_cannot_change_or_replace_a_decided_decision(self):
        decision, replacement = self._create_decided("Old"), self._create_decided("New", date_start="2027-01-01")
        with self.assertRefused("only an Adviser", exception=AccessError):
            decision.with_user(self.accountant).write({"name": "Changed"})
        with self.assertRaises(AccessError):
            self._replace(decision, replacement, user=self.accountant)
        with self.assertRefused(ADVISER_ONLY, exception=AccessError):
            decision.with_user(self.accountant)._replace_with(replacement)

    def test_only_an_adviser_deletes_an_open_question(self):
        decision = self._create_open(user=self.accountant)
        with self.assertRaises(AccessError):
            decision.with_user(self.accountant).unlink()
        decision.with_user(self.adviser).unlink()
        self.assertFalse(decision.exists())

    def test_adviser_does_everything(self):
        old = self._create_open("Old", user=self.adviser)
        old.with_user(self.adviser).write({"decided_by_id": self.decider.id, **DECIDED_VALUES})
        old.with_user(self.adviser).action_decide()
        new = self._create_decided("New", user=self.adviser, date_start="2027-01-01")
        self._replace(old, new)
        self.assertEqual((old.state, new.state), ("replaced", "decided"))

    def test_billing_and_readonly_users_only_read(self):
        decision = self._create_open()
        for user in (self.billing, self.auditor):
            with self.subTest(user=user.login):
                as_reader = decision.with_user(user)
                self.assertEqual(as_reader.read(["name"])[0]["name"], "Freight")
                self.assertFalse(as_reader.is_editable or as_reader.is_manageable)
                with self.assertRaises(AccessError):
                    as_reader.write({"name": "Changed"})
                with self.assertRaises(AccessError):
                    self._create_open(user=user)
                with self.assertRaises(AccessError):
                    as_reader.unlink()
                with self.assertRaises(AccessError):
                    self.env["account.decision.ask.to.read"].with_user(user).create({"decision_id": decision.id})

    def test_readers_comment_on_open_and_decided_decisions(self):
        for decision in (self._create_open(), self._create_decided()):
            for user in (self.billing, self.auditor):
                with self.subTest(user=user.name, state=decision.state):
                    message = decision.with_user(user).message_post(body="Seen by a reader")
                    self.assertEqual(message.author_id, user.partner_id)
                    self.assertIn(message, decision.message_ids)

    def test_employee_has_no_access(self):
        decision = self._create_open()
        with self.assertRaises(AccessError):
            decision.with_user(self.employee).read(["name"])
        with self.assertRaises(AccessError):
            self.Decision.with_user(self.employee).search([])
        menus = self.env["ir.ui.menu"].with_user(self.employee)._visible_menu_ids()
        self.assertNotIn(self.env.ref("account_decision.account_decision_menu").id, menus)

    def test_reading_groups_see_the_menu(self):
        menu = self.env.ref("account_decision.account_decision_menu")
        for user in (self.adviser, self.accountant, self.billing, self.auditor):
            with self.subTest(user=user.login):
                self.assertIn(menu.id, self.env["ir.ui.menu"].with_user(user)._visible_menu_ids())

    def test_decisions_of_another_company_are_hidden(self):
        decision = self._create_open()
        as_foreign = decision.with_user(self.foreign_accountant).with_company(self.other_company)
        self.assertFalse(as_foreign.search([("id", "=", decision.id)]))
        with self.assertRaises(AccessError):
            as_foreign.read(["name"])
        with self.assertRaises(AccessError):
            as_foreign.write({"name": "Changed"})

    def test_accountant_cannot_move_a_question_to_a_company_of_others(self):
        decision = self._create_open(user=self.accountant)
        with self.assertRaises(AccessError):
            decision.with_user(self.accountant).write({"company_id": self.other_company.id})
        with self.assertRaises(AccessError):
            self._create_open(user=self.accountant, company_id=self.other_company.id)

    def test_accounts_and_example_are_of_the_company(self):
        foreign_account = self._create_account("ZF200", "Foreign Freight", company=self.other_company)
        foreign_move = self._create_move(self.other_company)
        decision = self._create_open()
        with self.assertRefused("Foreign Freight", exception=UserError):
            decision.write({"account_ids": [Command.link(foreign_account.id)]})
        with self.assertRefused("Incompatible companies", exception=UserError):
            decision.write({"example_move_id": foreign_move.id})
        own_move = self._create_move()
        decision.with_user(self.accountant).write({"example_move_id": own_move.id})
        self.assertEqual(decision.example_move_id, own_move)

    def test_new_decision_takes_the_current_company(self):
        decision = self.Decision.with_user(self.accountant).create(
            {"name": "Default", "question": "<p>Which?</p>", "current_practice": "<p>None</p>"}
        )
        self.assertEqual(decision.company_id, self.company)
