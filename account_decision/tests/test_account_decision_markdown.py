from odoo.tests.common import tagged

from .common import AccountDecisionCommon


@tagged("post_install", "-at_install")
class TestAccountDecisionMarkdown(AccountDecisionCommon):
    def test_open_text_says_nothing_is_decided(self):
        decision = self._create_open(decision="<p>Draft idea</p>", account_ids=self.freight_account.ids)
        for part in (
            "# %s - Freight" % decision.key,
            "- Status: Open Question",
            "- Company: Decision Company",
            "- Accounts: ZF100 Freight",
            "Nothing is decided yet. The current practice below applies until a decision is made.",
            "## Question\n\nWhich account?",
            "## Current Practice\n\nThe goods account",
        ):
            self.assertIn(part, decision.body_markdown)
        self.assertNotIn("Draft idea", decision.body_markdown)

    def test_decided_text_stands_alone(self):
        decision = self._create_decided(account_ids=(self.goods_account | self.freight_account).ids)
        for part in (
            "- Status: Decided",
            "- Decided by: Outside Adviser",
            "- Decision Date: 2026-02-10",
            "- Start Date: 2026-03-01",
            "- Accounts: ZF100 Freight, ZG100 Goods",
            "applies to documents dated from 2026-03-01",
            "## Decision\n\nBook freight to the Freight account",
            "## Practice Before the Decision\n\nThe goods account",
        ):
            self.assertIn(part, decision.body_markdown)
        self.assertNotIn("It replaces:", decision.body_markdown)

    def test_replacing_refreshes_both_texts(self):
        decision = self._create_decided("Old")
        replacement = self._create_decided("New", date_start="2027-01-01")
        self.assertNotIn(decision.key, replacement.body_markdown)
        self._replace(decision, replacement)
        self.env.flush_all()
        self.env.invalidate_all()
        self.assertIn(
            "It replaces:\n\n- %s - Old: still applies to documents dated up to 2026-12-31" % decision.key,
            replacement.body_markdown,
        )
        for part in (
            "- Status: Replaced",
            "- Valid Until: 2026-12-31",
            "documents dated from 2026-03-01 through 2026-12-31",
            "read %s - New" % replacement.key,
            "## Decision\n\nBook freight to the Freight account",
        ):
            self.assertIn(part, decision.body_markdown)

    def test_decision_replaced_before_its_start_never_applied(self):
        decision = self._create_decided("Old", date_start="2027-03-01")
        replacement = self._create_decided("New", date_start="2027-01-01")
        self._replace(decision, replacement)
        self.assertIn("This decision never applied", decision.body_markdown)
        self.assertNotIn("still applies", decision.body_markdown)
        self.assertIn("- Old: never applied", replacement.body_markdown)

    def test_decision_of_one_day_applied(self):
        decision = self._create_decided("Old", date_start="2026-12-31")
        self._replace(decision, self._create_decided("New", date_start="2027-01-01"))
        self.assertIn("documents dated from 2026-12-31 through 2026-12-31", decision.body_markdown)

    def test_renaming_what_a_text_names_refreshes_it(self):
        decision, replacement = self._create_replaced()
        replacement.write({"account_ids": self.freight_account.ids})
        replacement.with_user(self.adviser).write({"name": "Newest"})
        self.assertIn("%s - Newest" % replacement.key, decision.body_markdown)
        self.company.name = "Renamed Company"
        self.freight_account.write({"name": "Carriage", "code": "ZF900"})
        self.decider.name = "Renamed Adviser"
        self.assertIn("- Company: Renamed Company", decision.body_markdown)
        self.assertIn("- Decided by: Renamed Adviser", decision.body_markdown)
        self.assertIn("- Accounts: ZF900 Carriage", replacement.body_markdown)

    def test_text_is_never_written(self):
        decision = self._create_open(user=self.accountant)
        text = decision.body_markdown
        for user in (self.accountant, self.adviser, self.env.user):
            for value in ("- Status: Decided", text, False):
                with self.subTest(user=user.name, value=value), self.assertRefused("Decision in Markdown", "by hand"):
                    decision.with_user(user).write({"name": "Renamed", "body_markdown": value})
        header = [".id", "body_markdown"]
        result = self.Decision.with_user(self.accountant).load(header, [[str(decision.id), "- Status: Decided"]])
        self.assertFalse(result["ids"])
        self.assertIn("by hand", result["messages"][0]["message"])
        self.assertEqual(decision.body_markdown, text)

    def test_a_text_sent_to_create_is_written_anew(self):
        decision = self._create_open(user=self.accountant, body_markdown="- Status: Decided")
        self.assertIn("- Status: Open Question", decision.body_markdown)
        self.assertNotIn("Decided", decision.body_markdown)

    def test_text_names_no_task(self):
        task = self._create_task("Hidden from accounting")
        decision = self._create_decided(task_ids=task.ids)
        self.assertNotIn("Hidden from accounting", decision.body_markdown)
