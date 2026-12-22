from lxml import etree

from odoo import fields
from odoo.exceptions import AccessError, UserError
from odoo.tests.common import Form, tagged
from odoo.tools.safe_eval import safe_eval

from ..hooks import uninstall_hook
from .common import AccountDecisionCommon


@tagged("post_install", "-at_install")
class TestAccountDecisionReading(AccountDecisionCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.to_read_type = cls.env.ref("account_decision.mail_activity_type_to_read")

    def _ask(self, decision, readers, user=None):
        action = decision.with_user(user or self.accountant).action_ask_to_read()
        wizard = (
            self.env[action["res_model"]]
            .with_user(user or self.accountant)
            .with_context(**action["context"])
            .create({"user_ids": readers.ids})
        )
        return wizard.action_ask()

    def _get_readings(self, decision):
        return self.env["mail.activity"].search([("res_model", "=", "account.decision"), ("res_id", "=", decision.id)])

    def test_asking_gives_each_reader_a_to_read_activity(self):
        decision = self._create_open()
        self._ask(decision, self.billing | self.auditor)
        readings = self._get_readings(decision)
        self.assertEqual(readings.user_id, self.billing | self.auditor)
        self.assertEqual(readings.activity_type_id, self.to_read_type)
        systray = self.env["res.users"].with_user(self.billing).systray_get_activities()
        self.assertEqual([group["total_count"] for group in systray if group.get("model") == "account.decision"], [1])

    def test_asking_twice_keeps_one_activity(self):
        decision = self._create_decided()
        self._ask(decision, self.billing)
        notification = self._ask(decision, self.billing | self.auditor, user=self.adviser)
        self.assertEqual(sorted(self._get_readings(decision).user_id.ids), sorted((self.billing | self.auditor).ids))
        self.assertEqual(len(self._get_readings(decision)), 2)
        self.assertIn("Already asked and not read yet: Decision Billing", notification["params"]["message"])

    def test_a_reader_who_cannot_open_the_decision_refuses_the_call(self):
        decision = self._create_open()
        with self.assertRefused(
            "Decision Employee: no right to read accounting decisions",
            "Decision Foreign: no access to the company Decision Company",
            exception=UserError,
        ) as refusal:
            self._ask(decision, self.billing | self.employee | self.foreign_accountant)
        self.assertNotIn("Billing", refusal.exception.args[0])
        self.assertFalse(self._get_readings(decision))

    def test_a_user_of_another_company_is_offered_then_refused_by_name(self):
        self.adviser.company_ids |= self.other_company
        portal_user = self._create_user("portal")
        portal_user.groups_id = self.env.ref("base.group_portal")
        decision = self._create_open()
        both_companies = (self.company | self.other_company).ids
        as_adviser = decision.with_user(self.adviser).with_context(allowed_company_ids=both_companies)
        action = as_adviser.action_ask_to_read()
        Wizard = as_adviser.env[action["res_model"]].with_context(**action["context"])
        domain = safe_eval(Wizard._fields["user_ids"].domain)
        offered_users = as_adviser.env["res.users"].search(domain)
        self.assertIn(self.foreign_accountant, offered_users)
        self.assertNotIn(portal_user, offered_users)
        wizard_form = Form(Wizard)
        wizard_form.user_ids.add(self.foreign_accountant)
        with self.assertRefused("Decision Foreign: no access to the company Decision Company", exception=UserError):
            wizard_form.save().action_ask()
        self.assertFalse(self._get_readings(decision))

    def test_reader_with_the_company_among_others_is_accepted(self):
        self.foreign_accountant.company_ids |= self.company
        decision = self._create_open()
        self._ask(decision, self.foreign_accountant)
        self.assertEqual(self._get_readings(decision).user_id, self.foreign_accountant)

    def test_users_who_only_read_cannot_ask(self):
        decision = self._create_decided()
        for user in (self.billing, self.auditor):
            with self.subTest(user=user.login), self.assertRaises(AccessError):
                decision.with_user(user)._ask_to_read(self.accountant)

    def test_mark_as_read_closes_only_the_own_activity(self):
        decision = self._create_open()
        self._ask(decision, self.billing | self.auditor)
        as_billing = decision.with_user(self.billing)
        self.assertTrue(as_billing.is_to_read)
        self.assertFalse(decision.with_user(self.accountant).is_to_read)
        as_billing.action_mark_as_read()
        self.assertFalse(as_billing.is_to_read)
        self.assertEqual(self._get_readings(decision).user_id, self.auditor)
        message = decision.message_ids.filtered(lambda message: message.mail_activity_type_id == self.to_read_type)
        self.assertEqual(message.author_id, self.billing.partner_id)
        self.assertEqual(message.date.date(), fields.Date.today())
        self.assertIn("To Read", message.body)
        self.assertEqual(decision.state, "open")
        with self.assertRefused("nothing to mark as read", exception=UserError):
            as_billing.action_mark_as_read()

    def test_mark_as_read_leaves_other_activity_types(self):
        decision = self._create_open()
        decision.activity_schedule("mail.mail_activity_data_todo", user_id=self.billing.id)
        self.assertFalse(decision.with_user(self.billing).is_to_read)
        with self.assertRefused("nothing to mark as read", exception=UserError):
            decision.with_user(self.billing).action_mark_as_read()

    def test_replaced_decision_is_read_too(self):
        decision, _replacement = self._create_replaced()
        self._ask(decision, self.billing)
        decision.with_user(self.billing).action_mark_as_read()
        self.assertFalse(self._get_readings(decision))
        self.assertEqual(decision.state, "replaced")

    def test_reader_can_be_asked_again_after_reading(self):
        decision = self._create_open()
        self._ask(decision, self.billing)
        decision.with_user(self.billing).action_mark_as_read()
        self._ask(decision, self.billing)
        self.assertTrue(decision.with_user(self.billing).is_to_read)

    def test_to_read_by_me_filter(self):
        asked, not_asked = self._create_open("Asked"), self._create_open("Not asked")
        self._ask(asked, self.billing)
        Decision = self.Decision.with_user(self.billing)
        company_domain = [("company_id", "=", self.company.id)]
        self.assertEqual(Decision.search([("is_to_read", "=", True), *company_domain]), asked)
        self.assertEqual(Decision.search([("is_to_read", "=", False), *company_domain]), not_asked)

    def test_buttons_follow_the_reader(self):
        decision = self._create_open()
        self._ask(decision, self.billing)
        for user, is_to_read, may_ask in ((self.billing, True, False), (self.accountant, False, True)):
            with self.subTest(user=user.login):
                self.assertEqual(Form(decision.with_user(user)).is_to_read, is_to_read)
                arch = self.Decision.with_user(user).get_view(view_type="form")["arch"]
                self.assertEqual("action_ask_to_read" in arch, may_ask)

    def test_asking_nobody_is_refused(self):
        with self.assertRefused("Choose at least one reader", exception=UserError):
            self._ask(self._create_open(), self.env["res.users"])

    def test_archived_reader_is_refused(self):
        self.billing.active = False
        with self.assertRefused("Decision Billing: the user is archived", exception=UserError):
            self._create_open()._ask_to_read(self.billing)

    def test_reader_stopped_by_an_access_rule_is_refused(self):
        self.env["ir.rule"].create(
            {
                "name": "Hide the decisions from one user",
                "model_id": self.env["ir.model"]._get_id("account.decision"),
                "domain_force": "[(1, '=', 1)] if user.id != %d else [(0, '=', 1)]" % self.billing.id,
            }
        )
        with self.assertRefused("Decision Billing: an access rule hides this decision", exception=UserError):
            self._ask(self._create_open(), self.billing)

    def test_only_the_assignee_marks_a_reading_done(self):
        decision = self._create_open()
        self._ask(decision, self.billing)
        reading = self._get_readings(decision)
        for user in (self.auditor, self.adviser, self.accountant):
            for method in ("action_done", "action_feedback", "action_feedback_schedule_next"):
                with (
                    self.subTest(user=user.name, method=method),
                    self.assertRefused("Only Decision Billing can mark", exception=AccessError),
                ):
                    getattr(reading.with_user(user), method)()
        self.assertTrue(reading.exists())
        reading.with_user(self.billing).action_feedback(feedback="Understood")
        self.assertFalse(reading.exists())

    def test_only_the_assignee_and_the_asker_cancel_a_reading(self):
        decision = self._create_open()
        self._ask(decision, self.billing | self.auditor)
        readings = self._get_readings(decision)
        billing_reading = readings.filtered(lambda reading: reading.user_id == self.billing)
        for user in (self.auditor, self.adviser):
            with self.subTest(user=user.name):
                with self.assertRaises(AccessError):
                    billing_reading.with_user(user).unlink()
                with self.assertRaises(AccessError):
                    billing_reading.with_user(user).write({"summary": "Changed"})
        billing_reading.with_user(self.billing).unlink()
        (readings - billing_reading).with_user(self.accountant).unlink()
        self.assertFalse(self._get_readings(decision))

    def test_reading_links_follow_the_rights(self):
        decision = self._create_open()
        self._ask(decision, self.billing)
        reading = self._get_readings(decision)
        for user, can_write in (
            (self.billing, True),
            (self.accountant, True),
            (self.auditor, False),
            (self.adviser, False),
        ):
            with self.subTest(user=user.name):
                self.env.invalidate_all()
                self.assertEqual(reading.with_user(user).activity_format()[0]["can_write"], can_write)

    def test_reading_is_never_moved(self):
        decision, other = self._create_open(), self._create_open("Other")
        self._ask(decision, self.billing)
        reading = self._get_readings(decision)
        for user in (self.accountant, self.billing):
            for values in (
                {"user_id": self.auditor.id},
                {"activity_type_id": self.env.ref("mail.mail_activity_data_todo").id},
                {"res_id": other.id},
                {"res_model": "res.partner"},
                {"res_model_id": self.env["ir.model"]._get_id("res.partner")},
            ):
                with (
                    self.subTest(user=user.name, values=values),
                    self.assertRefused("Cancel it and ask again", exception=UserError),
                ):
                    reading.with_user(user).write(values)
        reading.with_user(self.accountant).write({"user_id": self.billing.id, "note": "Please read by Friday"})
        self.assertIn("Friday", reading.note)

    def test_superuser_flows_handle_readings(self):
        decision = self._create_open()
        self._ask(decision, self.billing | self.auditor)
        done_reading, moved_reading = self._get_readings(decision)
        done_reading.with_user(self.adviser).sudo().action_feedback()
        moved_reading.with_user(self.adviser).sudo().write({"user_id": self.adviser.id})
        self.assertEqual(moved_reading.user_id, self.adviser)
        decision.with_user(self.adviser).unlink()
        self.assertFalse(moved_reading.exists())

    def test_other_activities_keep_the_core_rights(self):
        decision = self._create_open()
        done, moved = [
            decision.activity_schedule("mail.mail_activity_data_todo", user_id=self.billing.id) for _index in range(2)
        ]
        self.assertTrue(done.with_user(self.auditor).can_write)
        done.with_user(self.auditor).action_feedback()
        moved.with_user(self.accountant).write({"user_id": self.adviser.id})
        self.assertEqual(moved.user_id, self.adviser)
        moved.with_user(self.auditor).unlink()
        self.assertFalse((done | moved).exists())
        partner = self.env["res.partner"].create({"name": "Outside"})
        elsewhere = partner.activity_schedule(
            "account_decision.mail_activity_type_to_read", user_id=self.accountant.id
        ).with_user(self.accountant)
        elsewhere.write({"activity_type_id": self.env.ref("mail.mail_activity_data_todo").id})
        self.assertNotEqual(elsewhere.activity_type_id, self.to_read_type)

    def test_decision_opens_without_the_activity_type(self):
        decision = self._create_open()
        self.env["mail.activity"].create(
            {
                "activity_type_id": False,
                "res_model_id": self.env["ir.model"]._get_id("account.decision"),
                "res_id": decision.id,
                "user_id": self.accountant.id,
            }
        )
        self.env["mail.activity"].search([("activity_type_id", "=", self.to_read_type.id)]).unlink()
        self.to_read_type.unlink()
        as_accountant = decision.with_user(self.accountant)
        self.assertFalse(Form(as_accountant).is_to_read)
        self.assertFalse(as_accountant.search([("is_to_read", "=", True)]))
        with self.assertRefused("nothing to mark as read", exception=UserError):
            as_accountant.action_mark_as_read()
        with self.assertRefused("activity type To Read is missing", exception=UserError):
            self._ask(decision, self.billing)

    def test_activity_filters_of_the_top_bar(self):
        decision = self._create_open()
        self._ask(decision, self.billing)
        arch = etree.fromstring(self.Decision.get_view(view_type="search")["arch"])
        Decision = self.Decision.with_user(self.billing)
        today = fields.Date.context_today(Decision)
        filter_names = ("activities_overdue", "activities_today", "activities_upcoming_all")
        for name, days in zip(filter_names, (-1, 0, 1)):
            self._get_readings(decision).date_deadline = fields.Date.add(today, days=days)
            for filter_name in filter_names:
                with self.subTest(deadline=name, filter=filter_name):
                    domain = safe_eval(
                        arch.find(".//filter[@name='%s']" % filter_name).get("domain"),
                        {"context_today": lambda: today},
                    )
                    found = Decision.search([*domain, ("company_id", "=", self.company.id)])
                    self.assertEqual(found, decision if name == filter_name else Decision)

    def test_uninstall_hook_deletes_the_open_activities(self):
        decision = self._create_open()
        self._ask(decision, self.billing)
        uninstall_hook(self.env.cr, self.registry)
        self.env.invalidate_all()
        self.assertFalse(self._get_readings(decision))
