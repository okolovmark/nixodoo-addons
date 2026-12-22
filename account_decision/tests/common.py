import json
from contextlib import contextmanager
from uuid import uuid4

from odoo import Command
from odoo.exceptions import ValidationError
from odoo.osv.expression import normalize_domain
from odoo.tests.common import TransactionCase

DECIDED_VALUES = {
    "decision": "<p>Book freight to the Freight account</p>",
    "date_decided": "2026-02-10",
    "date_start": "2026-03-01",
}


class AccountDecisionCommon(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.company, cls.other_company = cls.env["res.company"].create(
            [{"name": "Decision Company"}, {"name": "Foreign Company"}]
        )
        cls.adviser = cls._create_user("adviser", "account.group_account_manager")
        cls.accountant = cls._create_user("accountant", "account.group_account_user")
        cls.billing = cls._create_user("billing", "account.group_account_invoice")
        cls.auditor = cls._create_user("auditor", "account.group_account_readonly")
        cls.employee = cls._create_user("employee")
        cls.foreign_accountant = cls._create_user("foreign", "account.group_account_user", company=cls.other_company)
        cls.decider = cls.env["res.partner"].create({"name": "Outside Adviser", "email": "outside@example.com"})
        cls.freight_account, cls.goods_account = [
            cls._create_account(code, name) for code, name in (("ZF100", "Freight"), ("ZG100", "Goods"))
        ]
        cls.Decision = cls.env["account.decision"].with_company(cls.company)

    @classmethod
    def _create_user(cls, name, *groups, company=None):
        company = company or cls.company
        login = "account_decision_%s_%s" % (name, uuid4().hex)
        group_ids = [cls.env.ref(group).id for group in ("base.group_user", *groups)]
        return (
            cls.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                {
                    "name": "Decision %s" % name.capitalize(),
                    "login": login,
                    "email": "%s@example.com" % login,
                    "company_id": company.id,
                    "company_ids": [Command.set(company.ids)],
                    "groups_id": [Command.set(group_ids)],
                }
            )
        )

    @classmethod
    def _create_account(cls, code, name, company=None):
        return cls.env["account.account"].create(
            {"code": code, "name": name, "account_type": "expense", "company_id": (company or cls.company).id}
        )

    @classmethod
    def _create_move(cls, company=None):
        company = company or cls.company
        journal = cls.env["account.journal"].create(
            {"name": "Decision Journal", "code": "ZDEC", "type": "general", "company_id": company.id}
        )
        return cls.env["account.move"].create({"move_type": "entry", "journal_id": journal.id})

    @classmethod
    def _create_task(cls, name="Freight task", **values):
        project = cls.env["project.project"].create(
            {"name": "Books", "privacy_visibility": "employees", "company_id": cls.company.id}
        )
        return cls.env["project.task"].create({"name": name, "project_id": project.id, **values})

    @classmethod
    def _create_open(cls, name="Freight", user=None, **values):
        user = user or cls.env.user
        return (
            cls.env["account.decision"]
            .with_user(user)
            .create(
                {
                    "name": name,
                    "company_id": cls.company.id,
                    "question": "<p>Which account?</p>",
                    "current_practice": "<p>The goods account</p>",
                    **values,
                }
            )
        )

    @classmethod
    def _create_decided(cls, name="Freight", user=None, **values):
        return cls._create_open(
            name, user=user, **{"state": "decided", "decided_by_id": cls.decider.id, **DECIDED_VALUES, **values}
        )

    @classmethod
    def _replace(cls, decision, replacement, user=None):
        Wizard = cls.env["account.decision.replace"].with_user(user or cls.adviser)
        Wizard.create({"decision_id": decision.id, "replacement_id": replacement.id}).action_replace()

    @classmethod
    def _create_replaced(cls):
        """A decision replaced by one that starts on 2027-01-01."""
        decision = cls._create_decided("Old")
        replacement = cls._create_decided("New", date_start="2027-01-01")
        cls._replace(decision, replacement)
        return decision, replacement

    def _is_shown(self, record_form, xpath):
        """Whether the form shows the node: it is in the view of the user and neither it nor a parent is invisible."""
        node = record_form._view["tree"].find(xpath)
        if node is None:
            return False
        for element in (node, *node.iterancestors()):
            invisible = json.loads(element.get("modifiers") or "{}").get("invisible", False)
            if isinstance(invisible, list):
                domain = normalize_domain([tuple(term) if isinstance(term, list) else term for term in invisible])
                invisible = record_form._get_modifier("node", "invisible", modmap={"node": {"invisible": domain}})
            if invisible:
                return False
        return True

    def _post_tracking(self):
        self.env.flush_all()
        self.env.cr.precommit.run()

    def _get_change_notes(self, decision):
        return decision.message_ids.filtered(lambda message: " changed</" in message.body).sorted("id")

    @contextmanager
    def assertRefused(self, *message_parts, exception=ValidationError):
        # assertRaises rolls the refused write back; assertRaisesRegex leaves it in the cache
        with self.assertRaises(exception) as refusal:
            yield refusal
        for message_part in message_parts:
            self.assertIn(message_part, refusal.exception.args[0])
