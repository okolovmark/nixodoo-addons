import json

from lxml import etree

from odoo import Command
from odoo.exceptions import AccessError
from odoo.tests.common import Form, tagged
from odoo.tools.safe_eval import safe_eval

from .common import AccountDecisionCommon


@tagged("post_install", "-at_install")
class TestAccountDecisionViews(AccountDecisionCommon):
    def _get_field_names(self, model, view_type="form"):
        arch = etree.fromstring(model.get_view(view_type=view_type)["arch"])
        # the fields of the record itself, not those of the lists in it
        return {node.get("name") for node in arch.iter("field") if next(node.iterancestors("field"), None) is None}

    def _create_project_user(self, name, *groups):
        return self._create_user(name, "project.group_project_user", *groups)

    def test_reader_without_project_rights_reads_every_field(self):
        task = self._create_task("Project only")
        decision, replacement = self._create_replaced()
        replacement.write({"task_ids": task.ids, "account_ids": self.freight_account.ids})
        replacement.write({"example_move_id": self._create_move().id})
        for user in (self.billing, self.auditor, self.accountant, self.adviser):
            for view_type in ("form", "tree", "kanban"):
                with self.subTest(user=user.login, view=view_type):
                    self.assertFalse(user.has_group("project.group_project_user"))
                    self.env.invalidate_all()
                    as_reader = (decision | replacement).with_user(user)
                    field_names = self._get_field_names(as_reader, view_type)
                    self.assertNotIn("task_ids", field_names)
                    self.assertEqual(len(as_reader.read(list(field_names))), 2)

    def test_project_user_sees_the_tasks_archived_ones_too(self):
        user = self._create_project_user("projectaccountant", "account.group_account_user")
        task = self._create_task("Archived", active=False)
        decision = self._create_open(task_ids=task.ids)
        self.env.invalidate_all()
        self.assertIn("task_ids", self._get_field_names(decision.with_user(user)))
        self.assertEqual(decision.with_user(user).task_ids, task)

    def test_accountant_files_a_question_through_the_form(self):
        decision_form = Form(self.Decision.with_user(self.accountant))
        decision_form.name = "Freight"
        decision_form.question = "<p>Which account?</p>"
        decision_form.current_practice = "<p>The goods account</p>"
        self.assertTrue(decision_form._get_modifier("date_start", "readonly"))
        decision = decision_form.save()
        self.assertEqual((decision.state, decision.company_id), ("open", self.company))

    def test_form_is_editable_by_state_and_role(self):
        replaced, _replacement = self._create_replaced()
        decided = self._create_decided()
        open_question = self._create_open()
        for user, decision, is_editable, is_dated in (
            (self.accountant, open_question, True, False),
            (self.accountant, decided, False, False),
            (self.adviser, open_question, True, True),
            (self.adviser, decided, True, False),
            (self.adviser, replaced, False, False),
        ):
            with self.subTest(user=user.login, state=decision.state):
                decision_form = Form(decision.with_user(user))
                self.assertEqual(not decision_form._get_modifier("name", "readonly"), is_editable)
                self.assertEqual(not decision_form._get_modifier("date_start", "readonly"), is_dated)

    def _fill_decision(self, decision_form):
        decision_form.name = "Freight"
        decision_form.decision = "<p>Book freight to the Freight account</p>"
        decision_form.decided_by_id = self.decider
        decision_form.date_decided = "2026-02-10"
        decision_form.date_start = "2026-03-01"

    def test_adviser_files_a_decision_directly(self):
        decision_form = Form(self.Decision.with_user(self.adviser))
        self.assertTrue(self._is_shown(decision_form, ".//button[@name='action_decide']"))
        self.assertTrue(self._is_shown(decision_form, ".//field[@name='is_already_decided']"))
        decision_form.is_already_decided = True
        self.assertEqual(decision_form.state, "decided")
        self._fill_decision(decision_form)
        self.assertTrue(self._is_shown(decision_form, ".//button[@name='action_decide']"))
        self.assertFalse(self._is_shown(decision_form, ".//button[@name='action_replace']"))
        decision = decision_form.save()
        decision.action_decide()
        self.assertEqual((decision.state, decision.decided_by_id), ("decided", self.decider))
        self.assertFalse(decision.question or decision.current_practice)
        self.assertFalse(self._is_shown(Form(decision), ".//field[@name='is_already_decided']"))

    def test_already_decided_can_be_unticked(self):
        decision_form = Form(self.Decision.with_user(self.adviser))
        decision_form.is_already_decided = True
        decision_form.is_already_decided = False
        self.assertEqual(decision_form.state, "open")
        self.assertTrue(decision_form._get_modifier("question", "required"))

    def test_new_form_keeps_a_default_status(self):
        decision_form = Form(self.Decision.with_user(self.adviser).with_context(default_state="decided"))
        self.assertEqual((decision_form.state, decision_form.is_already_decided), ("decided", True))

    def test_new_open_question_needs_its_texts_before_decide(self):
        decision_form = Form(self.Decision.with_user(self.adviser))
        self._fill_decision(decision_form)
        with self.assertRaisesRegex(AssertionError, "question is a required field"):
            decision_form.save()
        decision_form.question = "<p>Which account?</p>"
        with self.assertRaisesRegex(AssertionError, "current_practice is a required field"):
            decision_form.save()
        decision_form.current_practice = "<p>The goods account</p>"
        decision = decision_form.save()
        self.assertEqual(decision.state, "open")
        decision.action_decide()
        self.assertEqual(decision.state, "decided")

    def test_accountant_cannot_file_a_decision_directly(self):
        decision_form = Form(self.Decision.with_user(self.accountant))
        self.assertFalse(self._is_shown(decision_form, ".//button[@name='action_decide']"))
        self.assertFalse(self._is_shown(decision_form, ".//field[@name='is_already_decided']"))

    def test_buttons_follow_state_and_role(self):
        open_question, decided, replaced = self._create_open(), self._create_decided(), self._create_replaced()[0]
        for decision in (open_question, decided, replaced):
            decision._ask_to_read(self.billing)
        buttons = ("action_decide", "action_replace", "action_mark_as_read", "action_ask_to_read")
        for user, decision, shown_buttons in (
            (self.adviser, open_question, {"action_decide", "action_ask_to_read"}),
            (self.adviser, decided, {"action_replace", "action_ask_to_read"}),
            (self.adviser, replaced, {"action_ask_to_read"}),
            (self.accountant, open_question, {"action_ask_to_read"}),
            (self.accountant, decided, {"action_ask_to_read"}),
            (self.accountant, replaced, {"action_ask_to_read"}),
            (self.billing, open_question, {"action_mark_as_read"}),
            (self.billing, decided, {"action_mark_as_read"}),
            (self.billing, replaced, {"action_mark_as_read"}),
        ):
            decision_form = Form(decision.with_user(user))
            for button in buttons:
                with self.subTest(user=user.name, state=decision.state, button=button):
                    is_shown = self._is_shown(decision_form, ".//button[@name='%s']" % button)
                    self.assertEqual(is_shown, button in shown_buttons)
        open_question.with_user(self.billing).action_mark_as_read()
        self.env.invalidate_all()
        decision_form = Form(open_question.with_user(self.billing))
        self.assertFalse(self._is_shown(decision_form, ".//button[@name='action_mark_as_read']"))

    def test_decide_asks_to_confirm_what_locks(self):
        arch = etree.fromstring(self.Decision.get_view(view_type="form")["arch"])
        confirm = arch.find(".//button[@name='action_decide']").get("confirm") or ""
        for part in ("cannot be undone", "Company", "Decided by", "Decision Date", "Start Date"):
            self.assertIn(part, confirm)

    def test_adviser_corrects_only_the_text_of_a_decided_decision(self):
        user = self._create_user("companies", "account.group_account_manager")
        user.company_ids |= self.other_company
        for decision, is_decided in ((self._create_open(), False), (self._create_decided(), True)):
            decision_form = Form(decision.with_user(user))
            for field_name in ("company_id", "decided_by_id", "date_decided", "date_start"):
                # the web client follows the last node of a field, Form combines them all
                last_node = decision_form._view["tree"].xpath(
                    ".//field[@name='%s'][not(ancestor::field)]" % field_name
                )[-1]
                domain = json.loads(last_node.get("modifiers"))["readonly"]
                with self.subTest(state=decision.state, field=field_name):
                    self.assertEqual(bool(decision.with_user(user).filtered_domain(domain)), is_decided)
            self.assertFalse(decision_form._get_modifier("decision", "readonly"))
            for field_name in ("decision", "decided_by_id", "date_decided", "date_start"):
                with self.subTest(state=decision.state, required=field_name):
                    self.assertEqual(decision_form._get_modifier(field_name, "required"), is_decided)

    def test_question_and_practice_sections_follow_the_state(self):
        without_texts = self._create_decided("No texts", question="<p><br></p>", current_practice=False)
        for decision, shown_headings in (
            (self._create_open(), {"question_heading", "current_practice_heading"}),
            (self._create_decided(), {"question_heading", "former_practice_heading"}),
            (self._create_replaced()[0], {"question_heading", "former_practice_heading"}),
            (without_texts, set()),
        ):
            decision_form = Form(decision.with_user(self.adviser))
            for heading in ("question_heading", "current_practice_heading", "former_practice_heading"):
                with self.subTest(decision=decision.name, state=decision.state, heading=heading):
                    is_shown = self._is_shown(decision_form, ".//separator[@name='%s']" % heading)
                    self.assertEqual(is_shown, heading in shown_headings)
            for field_name in ("question", "current_practice"):
                with self.subTest(decision=decision.name, field=field_name):
                    is_shown = self._is_shown(decision_form, ".//field[@name='%s']" % field_name)
                    self.assertEqual(is_shown, bool(shown_headings))

    def test_form_says_a_decision_never_applied(self):
        decision = self._create_decided("Old", date_start="2027-03-01")
        self._replace(decision, self._create_decided("New", date_start="2027-01-01"))
        applied, replacement = self._create_replaced()
        for shown_decision, is_shown in ((decision, True), (applied, False), (replacement, False)):
            with self.subTest(decision=shown_decision.key):
                decision_form = Form(shown_decision.with_user(self.billing))
                self.assertEqual(self._is_shown(decision_form, ".//div[@name='never_applied']"), is_shown)

    def test_replacing_decision_lists_until_when_the_old_ones_apply(self):
        decision, replacement = self._create_replaced()
        for shown_decision, is_shown in ((replacement, True), (decision, False)):
            with self.subTest(decision=shown_decision.name):
                decision_form = Form(shown_decision.with_user(self.billing))
                self.assertEqual(self._is_shown(decision_form, ".//field[@name='former_ids']"), is_shown)
        arch = etree.fromstring(self.Decision.get_view(view_type="form")["arch"])
        for view_type in ("tree", "kanban"):
            with self.subTest(view=view_type):
                list_node = arch.find(".//field[@name='former_ids']/%s" % view_type)
                field_names = [node.get("name") for node in list_node.iter("field")]
                self.assertEqual(field_names, ["key", "name", "date_start", "date_end"])

    def test_kanban_card_cannot_be_dragged_and_labels_its_dates(self):
        arch = etree.fromstring(self.Decision.get_view(view_type="kanban")["arch"])
        self.assertEqual(arch.get("records_draggable"), "0")
        card_text = " ".join(arch.itertext())
        for field_name, label in (("date_start", "Start Date:"), ("date_end", "Valid Until:")):
            with self.subTest(field=field_name):
                self.assertIsNotNone(arch.find(".//field[@name='%s']" % field_name))
                self.assertIn(label, card_text)

    def test_replace_wizard_says_whose_last_day_it_shows(self):
        label = self.env["account.decision.replace"].fields_get(["date_end"])["date_end"]["string"]
        self.assertEqual(label, "Old Decision Valid Until")

    def test_hotkeys_do_not_clash(self):
        arch = etree.fromstring(self.Decision.get_view(view_type="form")["arch"])
        hotkeys = [button.get("data-hotkey") for button in arch.iter("button")]
        self.assertNotIn("m", hotkeys)
        self.assertEqual(len(hotkeys), len(set(hotkeys)))

    def test_decision_text_cannot_be_typed_on_a_replaced_decision(self):
        replaced, _replacement = self._create_replaced()
        self.assertTrue(Form(replaced.with_user(self.adviser))._get_modifier("decision", "readonly"))

    def test_search_finds_title_key_text_and_account(self):
        decision = self._create_decided("Carriage", account_ids=self.freight_account.ids)
        arch = etree.fromstring(self.Decision.get_view(view_type="search")["arch"])
        filter_domain = arch.find(".//field[@name='name']").get("filter_domain")
        for words in (decision.key, "Carriage", "Which account?", "The goods account", "to the Freight account"):
            with self.subTest(words=words):
                domain = [*safe_eval(filter_domain, {"self": words}), ("company_id", "=", self.company.id)]
                self.assertIn(decision, self.Decision.search(domain))
        for field_name in ("account_ids", "decided_by_id"):
            self.assertIsNotNone(arch.find(".//field[@name='%s']" % field_name))

    def test_task_tab_lists_the_linked_decisions(self):
        user = self._create_project_user("projectbilling", "account.group_account_invoice")
        task, other_task = self._create_task("Linked"), self._create_task("Not linked")
        decision = self._create_decided(task_ids=task.ids)
        foreign = self._create_decided("Foreign", company_id=self.other_company.id, task_ids=task.ids)
        self.env.invalidate_all()
        self.assertEqual(task.with_user(user).accounting_decision_ids, decision)
        self.assertNotIn(foreign, task.with_user(user).accounting_decision_ids)
        self.assertFalse(other_task.with_user(user).accounting_decision_ids)
        self.assertIn("accounting_decision_ids", self._get_field_names(task.with_user(user)))
        page = etree.fromstring(task.with_user(user).get_view(view_type="form")["arch"]).find(
            ".//page[@name='accounting_decisions']"
        )
        self.assertEqual(json.loads(page.get("modifiers")), {"invisible": [["accounting_decision_ids", "=", []]]})
        columns = [node.get("name") for node in page.find(".//tree").iter("field")]
        self.assertEqual(columns, ["key", "name", "state"])

    def test_task_tab_follows_links_users_and_companies_at_once(self):
        user = self._create_project_user("projectadviser", "account.group_account_manager")
        user.company_ids |= self.other_company
        task = self._create_task("Linked").with_user(user).with_context(allowed_company_ids=self.company.ids)
        self.assertFalse(task.accounting_decision_ids)
        decision = self._create_open(task_ids=task.ids)
        self.assertEqual(task.accounting_decision_ids, decision)
        foreign = self._create_open("Foreign", company_id=self.other_company.id, task_ids=task.ids)
        self.assertEqual(task.accounting_decision_ids, decision)
        both_companies = (self.company | self.other_company).ids
        self.assertEqual(
            task.with_context(allowed_company_ids=both_companies).accounting_decision_ids, decision | foreign
        )
        self.assertEqual(task.sudo().accounting_decision_ids, decision | foreign)
        foreign.company_id = self.company
        self.assertEqual(task.accounting_decision_ids, decision | foreign)
        decision.write({"task_ids": [Command.clear()]})
        self.assertEqual(task.accounting_decision_ids, foreign)
        foreign.unlink()
        self.assertFalse(task.accounting_decision_ids)

    def test_task_opens_without_accounting_rights(self):
        user = self._create_project_user("projectonly")
        task = self._create_task("Linked")
        self._create_decided(task_ids=task.ids)
        self.env.invalidate_all()
        as_user = task.with_user(user)
        field_names = self._get_field_names(as_user)
        self.assertNotIn("accounting_decision_ids", field_names)
        self.assertTrue(as_user.read(list(field_names)))
        self.assertNotIn("accounting_decisions", as_user.get_view(view_type="form")["arch"])
        # read() with no names reads every field of fields_get
        self.assertNotIn("accounting_decision_ids", as_user.fields_get())
        with self.assertRaises(AccessError):
            as_user.read(["accounting_decision_ids"])

    def test_a_task_write_cannot_link_a_decision(self):
        user = self._create_project_user("projectbilling", "account.group_account_invoice")
        task = self._create_task("Not linked")
        decision = self._create_decided()
        task.with_user(user).write({"accounting_decision_ids": [Command.link(decision.id)]})
        self.env.flush_all()
        self.env.invalidate_all()
        self.assertFalse(decision.task_ids)
