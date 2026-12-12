import logging
from contextlib import contextmanager
from dataclasses import replace
from datetime import date
from unittest.mock import patch
from urllib.parse import urlsplit

from odoo import api
from odoo.exceptions import MissingError, UserError
from odoo.tests import HttpCase, new_test_user, tagged
from odoo.tools import mute_logger

from odoo.addons.ai_assistant.models.ai_assistant_exchange import APP_ACTION_TAG, APP_MENU

from .test_ai_assistant_modes import MODE, MODE_LINK

# Kept in step with ai_assistant_mode_tour.js.
DRAFT = "AI Assistant Draft Acme"
EDITED_DRAFT = "AI Assistant Draft Edited"
OTHER_DRAFT = "AI Assistant Draft Beta"
SENT_DRAFT = "AI Assistant Draft Sent"
SENT_QUESTION = "Price the draft."
SAVING_DRAFT = "AI Assistant Draft Saving"
NEXT_QUESTION = "Then ship it."
RETRIED_DRAFT = "AI Assistant Draft Retried"
TAKEN_DRAFT = "AI Assistant Draft Taken"
KEPT_DRAFT = "AI Assistant Draft Kept"
UNREADABLE_DRAFT = "AI Assistant Draft Unreadable"
FIXED_DRAFT = "AI Assistant Draft Fixed"
PRESSED_DRAFT = "AI Assistant Draft Pressed"
PRESSED_AGAIN_DRAFT = "AI Assistant Draft Pressed Again"
STATUS_DRAFT = "AI Assistant Draft Status"
UNFROZEN_DRAFT = "AI Assistant Draft Unfrozen"
CHILD_CONTACT = "AI Assistant Draft Child"
RENAMED_CHILD = "AI Assistant Draft Child Renamed"
BROKEN_DRAFT = "AI Assistant Draft Broken"
FAILING_DRAFT = "AI Assistant Draft Failing"
THIRD_DRAFT = "AI Assistant Draft Third"
SEND_TYPED_DRAFT = "AI Assistant Draft Typed On Send"
NEW_CHAT_TYPED_DRAFT = "AI Assistant Draft Typed On New Chat"
SAVED_DATE = date(2026, 12, 1)
REFUSED_EMAIL = "refused.draft@example.com"
ASK_REFUSAL = "The AI Assistant is away."
DRAFT_BUTTON = "action_ai_assistant_tour_button"
NEXT_BUTTON = "action_ai_assistant_tour_next"
PLAIN_MODE = replace(MODE, key="test_plain", label="Test plain", intro="", steps=(), examples=())
# The narrowest common phone: what fits at 360 px fits at 375, both below Odoo's smallest breakpoint.
PHONE_SIZE = "360x732"


@contextmanager
def muting_refusals(*messages):
    """Drop the warnings odoo.http logs for the refusals a test raises on purpose, `messages`: CI fails on any
    warning in the log. Every other line stays."""

    def is_other(record):
        return not (record.levelno == logging.WARNING and record.getMessage() in messages)

    logger = logging.getLogger("odoo.http")
    logger.addFilter(is_other)
    try:
        yield
    finally:
        logger.removeFilter(is_other)


class ModeTourCase(HttpCase):
    """The app opened on a conversation of MODE, whose draft is a contact."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        engine_cls = type(cls.env["ai.assistant.engine"])
        original_modes = engine_cls._assistant_modes
        cls.startClassPatcher(
            patch.object(engine_cls, "_assistant_modes", lambda engine: {**original_modes(engine), MODE.key: MODE})
        )
        cls.owner = new_test_user(
            cls.env, login="test_mode_owner", name="Mona Mode", groups="base.group_user,base.group_partner_manager"
        )
        cls.draft, cls.other_draft = cls.env["res.partner"].create([{"name": DRAFT}, {"name": OTHER_DRAFT}])
        cls.conversation = (
            cls.env["ai.conversation"]
            .sudo()
            .create(
                {
                    "assistant": "app",
                    "user_id": cls.owner.id,
                    "assistant_mode": MODE.key,
                    "draft_model": "res.partner",
                    "draft_id": cls.draft.id,
                }
            )
        )
        cls.exchange = (
            cls.env["ai.assistant.exchange"]
            .sudo()
            .create(
                {
                    "kind": "app",
                    "user_id": cls.owner.id,
                    "conversation_id": cls.conversation.id,
                    "assistant_mode": MODE.key,
                    "state": "answered",
                    "question": "Draft it.",
                    "answer": "Drafted.",
                }
            )
        )

    def _start_tour(self, tour):
        url = urlsplit(self.conversation._app_url())
        self.start_tour(f"{url.path}#{url.fragment}", tour, login=self.owner.login)

    @contextmanager
    def _refusing_taken_name(self):
        partner_cls = type(self.env["res.partner"])
        write = partner_cls.write

        def refuse_taken_name(records, vals):
            if vals.get("name") == TAKEN_DRAFT:
                raise UserError("This name is taken.")
            return write(records, vals)

        with patch.object(partner_cls, "write", refuse_taken_name), muting_refusals("This name is taken."):
            yield

    @contextmanager
    def _refusing_to_read(self, partner, error_cls=MissingError):
        """Yield the list of the reads of `partner`, each raising `error_cls`."""
        partner_cls = type(self.env["res.partner"])
        read = partner_cls.read
        refused_reads = []

        def refuse_partner(records, *args, **kwargs):
            if partner.id in records.ids:
                refused_reads.append(records.ids)
                raise error_cls("This draft cannot be read.")
            return read(records, *args, **kwargs)

        with patch.object(partner_cls, "read", refuse_partner), muting_refusals("This draft cannot be read."):
            yield refused_reads

    def _add_conversation(self, draft, question):
        conversation = (
            self.env["ai.conversation"]
            .sudo()
            .create(
                {
                    "assistant": "app",
                    "user_id": self.owner.id,
                    "assistant_mode": MODE.key,
                    "draft_model": "res.partner",
                    "draft_id": draft.id,
                }
            )
        )
        self.env["ai.assistant.exchange"].sudo().create(
            {
                "kind": "app",
                "user_id": self.owner.id,
                "conversation_id": conversation.id,
                "assistant_mode": MODE.key,
                "state": "answered",
                "question": question,
                "answer": "Drafted.",
            }
        )
        return conversation

    def _add_to_contact_form_header(self, arch):
        self.env["ir.ui.view"].create(
            {
                "name": "res.partner.form.ai_assistant_tour_header",
                "model": "res.partner",
                "inherit_id": self.env.ref("base.view_partner_form").id,
                "arch": f'<xpath expr="//sheet" position="before"><header>{arch}</header></xpath>',
            }
        )


@tagged("post_install", "-at_install")
class TestAiAssistantModeTour(ModeTourCase):
    def test_the_draft_shows_beside_the_thread_is_saved_before_the_app_leaves_it_and_waits_under_a_banner_when_dirty(
        self,
    ):
        self._start_tour("ai_assistant_mode_draft_tour")
        self.assertEqual(self.draft.name, "AI Assistant Draft Edited")
        self.assertEqual(self.other_draft.name, f"{OTHER_DRAFT} Edited", "the draft a tool set once the form saved")

    def test_show_saves_the_typed_draft_then_loads_the_one_set_meanwhile_taking_no_input_and_a_question_is_sent(self):
        self._start_tour("ai_assistant_mode_send_tour")
        self.assertEqual(self.draft.name, SENT_DRAFT, "saved when the question was sent")
        self.assertEqual(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]), 1, "sent once"
        )

    def test_a_question_sent_while_the_draft_saves_waits_for_that_save_and_goes_as_sent(self):
        self._start_tour("ai_assistant_mode_send_while_saving_tour")
        self.assertEqual(self.draft.name, SAVING_DRAFT)
        Exchange = self.env["ai.assistant.exchange"]
        sent = Exchange.search([("question", "=", SENT_QUESTION)])
        self.assertEqual(len(sent), 1, "sent once, as written when sent")
        self.assertEqual(sent.attachment_id.name, "parts.csv", "with the file attached when sent")
        self.assertFalse(Exchange.search_count([("question", "=", NEXT_QUESTION)]), "written after it was sent")

    def test_a_question_sent_while_show_saves_waits_for_that_save_and_a_failed_one_keeps_the_form_and_the_banner(self):
        with self._refusing_taken_name():
            self._start_tour("ai_assistant_mode_send_while_reloading_tour")
        self.assertEqual(self.draft.name, DRAFT)
        self.assertFalse(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]),
            "a question whose draft could not be saved is not sent",
        )

    def test_a_draft_set_while_a_question_s_save_runs_waits_then_loads_once_that_save_has_settled(self):
        self._start_tour("ai_assistant_mode_reload_while_sending_tour")
        self.assertEqual(self.draft.name, SAVING_DRAFT, "saved once, by the question's save")
        self.assertEqual(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]), 1, "sent once"
        )

    def test_once_a_question_s_save_succeeds_the_draft_waiting_under_the_banner_loads_taking_no_input_meanwhile(self):
        self._start_tour("ai_assistant_mode_kept_draft_tour")
        self.assertEqual(self.draft.name, FIXED_DRAFT, "saved when the question was sent")
        self.assertEqual(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]), 1, "sent once"
        )

    def test_a_button_of_the_draft_saves_it_as_the_pane_s_saves_do_and_a_draft_set_while_its_action_runs_waits(self):
        partner_cls = type(self.env["res.partner"])
        pressed_names = []
        with patch.object(
            partner_cls, DRAFT_BUTTON, lambda records: pressed_names.extend(records.mapped("name")), create=True
        ):
            self._add_to_contact_form_header(f'<button name="{DRAFT_BUTTON}" type="object" string="Press"/>')
            self._start_tour("ai_assistant_mode_button_tour")
        self.assertEqual(self.draft.name, PRESSED_AGAIN_DRAFT, "saved by the button")
        self.assertEqual(
            pressed_names, [PRESSED_DRAFT, PRESSED_AGAIN_DRAFT], "the button ran once a press, on the draft as saved"
        )

    def test_a_button_failing_before_its_action_runs_leaves_the_pane_taking_input_and_a_draft_set_then_waits(self):
        pressed_names = []
        with patch.object(
            type(self.env["res.partner"]),
            DRAFT_BUTTON,
            lambda records: pressed_names.extend(records.mapped("name")),
            create=True,
        ):
            self._add_to_contact_form_header(
                f"""<button name="{DRAFT_BUTTON}" type="object" string="Press"
                            context="{{'ai_assistant_tour': context_today().nope()}}"/>"""
            )
            self._start_tour("ai_assistant_mode_button_broken_tour")
        self.assertFalse(pressed_names, "the button's method never ran")

    def test_a_failed_save_of_a_button_ends_it_and_a_save_button_of_the_form_loads_the_draft_that_waits(self):
        pressed_names = []
        with patch.object(
            type(self.env["res.partner"]),
            DRAFT_BUTTON,
            lambda records: pressed_names.extend(records.mapped("name")),
            create=True,
        ):
            self._add_to_contact_form_header(
                f'<button name="{DRAFT_BUTTON}" type="object" string="Press"/><button special="save" string="Keep"/>'
            )
            self._start_tour("ai_assistant_mode_button_save_fails_tour")
        self.assertFalse(pressed_names, "the button's method never ran")
        self.assertEqual(self.draft.name, FIXED_DRAFT, "saved by the form's Save")
        self.assertEqual(self.other_draft.name, f"{OTHER_DRAFT} Edited", "saved by the form's Keep")

    def test_another_conversation_opened_while_a_button_of_the_draft_runs_shows_its_draft_the_app_s_save_alone(self):
        self._add_conversation(self.other_draft, "Draft that.")
        with patch.object(type(self.env["res.partner"]), DRAFT_BUTTON, lambda records: None, create=True):
            self._add_to_contact_form_header(
                f"""<button name="{DRAFT_BUTTON}" type="object" string="Press"
                            context="{{'ai_assistant_tour': context_today().nope()}}"/>"""
            )
            self._start_tour("ai_assistant_mode_switch_while_button_runs_tour")

    def test_a_cancel_button_of_the_draft_s_clean_form_loads_the_draft_waiting_under_the_banner(self):
        with patch.object(type(self.env["res.partner"]), DRAFT_BUTTON, lambda records: None, create=True):
            self._add_to_contact_form_header(
                f'<button name="{DRAFT_BUTTON}" type="object" string="Press"/><button special="cancel" string="Drop"/>'
            )
            self._start_tour("ai_assistant_mode_cancel_button_tour")
        self.assertEqual(self.other_draft.name, OTHER_DRAFT, "the name typed before Drop not saved")

    def test_a_question_asked_before_another_conversation_is_opened_leaves_the_employee_there_with_its_draft(self):
        self.exchange.state = "unavailable"
        self._add_conversation(self.other_draft, "Draft that.")
        self._start_tour("ai_assistant_mode_switch_while_asking_tour")
        Exchange = self.env["ai.assistant.exchange"]
        self.assertEqual(Exchange.search_count([("retry_of_id", "=", self.exchange.id)]), 1, "asked again once")
        self.assertEqual(
            Exchange.search([("question", "=", SENT_QUESTION)]).conversation_id.draft_id,
            self.other_draft.id,
            "sent from the conversation of the other draft",
        )
        self.assertEqual(Exchange.search_count([("question", "=", NEXT_QUESTION)]), 1, "the new chat's question")
        self.assertEqual(self.draft.name, SEND_TYPED_DRAFT, "saved when the new chat was started")
        self.assertEqual(self.other_draft.name, NEW_CHAT_TYPED_DRAFT, "saved when the new chat's conversation opened")

    def test_a_new_chat_started_while_a_new_chat_s_question_is_sent_stays_empty_and_its_question_starts_another(self):
        self._add_conversation(self.other_draft, "Draft that.")
        self._start_tour("ai_assistant_mode_new_chat_while_asking_tour")
        Exchange = self.env["ai.assistant.exchange"]
        sent = Exchange.search([("question", "=", SENT_QUESTION)])
        asked_next = Exchange.search([("question", "=", NEXT_QUESTION)])
        self.assertEqual((len(sent), len(asked_next)), (1, 1), "each sent once")
        self.assertNotEqual(asked_next.conversation_id, sent.conversation_id, "the second new chat starts its own")

    def test_a_question_or_retry_failing_once_the_employee_left_or_leaves_its_chat_is_said_so_with_the_question(self):
        self.exchange.state = "unavailable"
        other_conversation = self._add_conversation(self.other_draft, "Draft that.")

        # As app_ask is: without it, the RPC reads the question as the ids of the records.
        @api.model
        def refuse_ask(model, question, **kwargs):
            raise UserError(ASK_REFUSAL)

        def refuse_retry(records, exchange_id):
            raise UserError(ASK_REFUSAL)

        conversation_cls = type(self.env["ai.conversation"])
        with (
            patch.object(conversation_cls, "app_ask", refuse_ask),
            patch.object(conversation_cls, "app_retry", refuse_retry),
            muting_refusals(ASK_REFUSAL),
        ):
            self._start_tour("ai_assistant_mode_failed_ask_tour")
        self.assertFalse(self.conversation.exists(), "deleted while its question was sent")
        self.assertFalse(other_conversation.exists(), "deleted while its question was sent")
        self.assertEqual(self.other_draft.name, EDITED_DRAFT, "saved as the app left its conversation")

    def test_a_question_sent_again_whose_thread_goes_while_its_file_is_read_is_said_not_sent_once(self):
        # As app_ask is: without it, the RPC reads the question as the ids of the records.
        @api.model
        def refuse_ask(model, question, **kwargs):
            raise UserError(ASK_REFUSAL)

        with (
            patch.object(type(self.env["ai.conversation"]), "app_ask", refuse_ask),
            muting_refusals(ASK_REFUSAL),
        ):
            self._start_tour("ai_assistant_mode_gone_while_reading_tour")

    def test_a_question_stopped_by_its_file_s_read_once_its_thread_went_is_said_not_sent_even_edited(self):
        self._start_tour("ai_assistant_mode_gone_while_reading_fails_tour")

    def test_text_typed_in_a_list_of_the_draft_or_a_value_left_invalid_keeps_a_draft_set_meanwhile_waiting(self):
        self.env["res.partner"].create({"name": CHILD_CONTACT, "parent_id": self.draft.id})
        self.env["ir.ui.view"].create(
            {
                "name": "res.partner.form.ai_assistant_tour_list",
                "model": "res.partner",
                "inherit_id": self.env.ref("base.view_partner_form").id,
                "arch": """
                    <data>
                        <xpath expr="//field[@name='child_ids']" position="attributes">
                            <attribute name="mode">list</attribute>
                        </xpath>
                        <xpath expr="//field[@name='child_ids']" position="inside">
                            <list editable="bottom"><field name="name"/></list>
                        </xpath>
                        <xpath expr="//sheet" position="inside">
                            <field name="color"/>
                        </xpath>
                    </data>
                """,
            }
        )
        self._start_tour("ai_assistant_mode_typed_in_list_tour")
        self.assertEqual(self.draft.child_ids.mapped("name"), [RENAMED_CHILD], "saved by Show")

    def test_drafts_set_while_the_form_s_onchange_runs_give_the_focus_back_to_its_field_once_the_form_stays(self):
        self._start_tour("ai_assistant_mode_overlapping_checks_tour")

    def test_an_onchange_failing_as_the_pane_applies_the_typed_text_is_shown_once_and_the_draft_set_waits(self):
        partner_cls = type(self.env["res.partner"])
        onchange = partner_cls.onchange

        def refuse_email(records, values, field_name, field_onchange):
            if values.get("email") == REFUSED_EMAIL:
                raise UserError("This email is refused.")
            return onchange(records, values, field_name, field_onchange)

        with patch.object(partner_cls, "onchange", refuse_email), muting_refusals("This email is refused."):
            self._start_tour("ai_assistant_mode_onchange_fails_tour")

    def test_a_date_typed_in_the_draft_not_yet_applied_keeps_a_draft_set_meanwhile_waiting_and_show_saves_one(self):
        # Odoo 18's contact has no date to type: the test gives it one
        self.env["ir.model.fields"].create(
            {
                "name": "x_ai_tour_date",
                "field_description": "Tour Date",
                "model_id": self.env["ir.model"]._get_id("res.partner"),
                "ttype": "date",
            }
        )
        self.env["ir.ui.view"].create(
            {
                "name": "res.partner.form.ai_assistant_tour_date",
                "model": "res.partner",
                "inherit_id": self.env.ref("base.view_partner_form").id,
                "arch": """<xpath expr="//field[@name='email']" position="after"><field name="x_ai_tour_date"/></xpath>""",
            }
        )
        self._start_tour("ai_assistant_mode_typed_date_tour")
        self.assertFalse(self.draft.x_ai_tour_date, "discarded")
        self.assertEqual(self.other_draft.x_ai_tour_date, SAVED_DATE, "saved by Show")

    def test_a_field_failing_as_the_pane_applies_the_input_is_shown_by_odoo_and_the_clean_draft_loads(self):
        self._start_tour("ai_assistant_mode_input_error_tour")

    def test_a_form_on_screen_stays_until_the_next_is_there_however_often_the_pane_reloads_meanwhile(self):
        third = self.env["res.partner"].create({"name": THIRD_DRAFT})
        for question, draft in (("Draft that.", self.other_draft), ("Draft the third.", third)):
            self._add_conversation(draft, question)
        self._start_tour("ai_assistant_mode_reload_while_loading_tour")

    def test_a_draft_set_while_a_wizard_of_the_draft_is_open_waits_and_a_second_wizard_failing_freezes_no_pane(self):
        views = {}

        def opening(view_key):
            return lambda records: {
                "type": "ir.actions.act_window",
                "res_model": "res.partner",
                "res_id": records.id,
                "views": [[views[view_key].id, "form"]],
                "target": "new",
            }

        partner_cls = type(self.env["res.partner"])
        with (
            patch.object(partner_cls, DRAFT_BUTTON, opening("wizard"), create=True),
            patch.object(partner_cls, NEXT_BUTTON, opening("broken"), create=True),
        ):
            # Created once the buttons' methods exist: the view checks them.
            views["wizard"], views["broken"] = self.env["ir.ui.view"].create(
                [
                    {
                        "name": "res.partner.form.ai_assistant_tour_wizard",
                        "model": "res.partner",
                        "type": "form",
                        "priority": 99,
                        "arch": f"""
                            <form>
                                <field name="name"/>
                                <footer>
                                    <button string="Apply" special="save" class="btn-primary"/>
                                    <button name="{NEXT_BUTTON}" type="object" string="Next"/>
                                </footer>
                            </form>
                        """,
                    },
                    {
                        "name": "res.partner.form.ai_assistant_tour_broken_wizard",
                        "model": "res.partner",
                        "type": "form",
                        "priority": 99,
                        "arch": '<form><field name="display_name" widget="ai_assistant_mode_tour_missing_template"/></form>',
                    },
                ]
            )
            self._add_to_contact_form_header(f'<button name="{DRAFT_BUTTON}" type="object" string="Press"/>')
            self._start_tour("ai_assistant_mode_wizard_tour")
        self.assertEqual(self.draft.name, UNFROZEN_DRAFT, "saved from the pane after the second wizard failed")

    def test_a_statusbar_click_saves_the_draft_as_the_pane_s_saves_do_and_then_loads_the_draft_set_meanwhile(self):
        self._add_to_contact_form_header("""<field name="type" widget="statusbar" options="{'clickable': '1'}"/>""")
        self._start_tour("ai_assistant_mode_statusbar_tour")
        self.assertEqual((self.draft.name, self.draft.type), (STATUS_DRAFT, "invoice"), "saved by the statusbar")

    def test_a_draft_set_while_a_dialog_of_the_draft_s_form_is_open_waits_and_the_dialog_s_save_lands_on_the_form(self):
        self._start_tour("ai_assistant_mode_dialog_tour")
        self.assertEqual(self.draft.child_ids.mapped("name"), [CHILD_CONTACT], "the dialog's contact saved")

    def test_show_whose_save_throws_keeps_the_draft_and_one_whose_draft_fails_to_load_says_so_in_the_pane(self):
        unreadable = self.env["res.partner"].create({"name": UNREADABLE_DRAFT})
        with self._refusing_to_read(unreadable):
            self._start_tour("ai_assistant_mode_draft_fails_tour")
        self.assertEqual(self.draft.name, KEPT_DRAFT, "saved by Show before the draft that failed to load")

    def test_a_draft_that_cannot_be_opened_is_said_so_and_loaded_again_only_for_another_draft_or_version(self):
        unreadable = self.env["res.partner"].create({"name": UNREADABLE_DRAFT})
        self.conversation.sudo().draft_id = unreadable.id
        with self._refusing_to_read(unreadable) as refused_reads:
            self._start_tour("ai_assistant_mode_unopened_draft_tour")
        self.assertEqual(len(refused_reads), 2, "loaded when opened and when set again, not when the app renders")
        self.assertFalse(self.other_draft.exists(), "the draft the tour deleted under the pane")

    def test_an_owl_error_in_the_draft_s_form_reaches_the_console_and_the_pane_says_no_more_than_unopened(self):
        self.env["res.partner"].create({"name": BROKEN_DRAFT})
        self.env["ir.ui.view"].create(
            {
                "name": "res.partner.form.ai_assistant_tour_missing_template",
                "model": "res.partner",
                "inherit_id": self.env.ref("base.view_partner_form").id,
                "arch": f"""
                    <xpath expr="//sheet" position="inside">
                        <field name="display_name" widget="ai_assistant_mode_tour_missing_template"
                               invisible="name != '{BROKEN_DRAFT}'"/>
                    </xpath>
                """,
            }
        )
        self._start_tour("ai_assistant_mode_owl_error_tour")

    @mute_logger("odoo.http")
    def test_a_draft_load_failing_on_a_server_error_or_a_lost_connection_is_shown_by_odoo_the_pane_saying_no_more(self):
        failing = self.env["res.partner"].create({"name": FAILING_DRAFT})
        with self._refusing_to_read(failing, KeyError):
            self._start_tour("ai_assistant_mode_draft_load_errors_tour")

    def test_retry_saves_the_draft_first_and_a_draft_that_cannot_be_saved_keeps_the_question_unasked(self):
        self.exchange.state = "unavailable"
        self._start_tour("ai_assistant_mode_retry_tour")
        self.assertEqual(self.draft.name, RETRIED_DRAFT, "saved when the question was retried")
        self.assertEqual(
            self.env["ai.assistant.exchange"].search_count([("retry_of_id", "=", self.exchange.id)]),
            1,
            "asked again once",
        )


@tagged("post_install", "-at_install")
class TestAiAssistantModePhoneTour(ModeTourCase):
    browser_size = PHONE_SIZE
    touch_enabled = True

    def test_a_phone_shows_the_thread_and_the_draft_in_turn_and_the_banner_within_the_screen(self):
        self._start_tour("ai_assistant_mode_draft_phone_tour")
        self.assertFalse(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]),
            "a question whose draft cannot be saved is not sent",
        )
        self.assertEqual(self.draft.name, EDITED_DRAFT, "saved by Show before the draft the tool set")

    def test_a_question_failing_once_back_showed_the_list_or_while_back_saves_the_draft_is_said_not_sent(self):
        # As app_ask is: without it, the RPC reads the question as the ids of the records.
        @api.model
        def refuse_ask(model, question, **kwargs):
            raise UserError(ASK_REFUSAL)

        with (
            patch.object(type(self.env["ai.conversation"]), "app_ask", refuse_ask),
            muting_refusals(ASK_REFUSAL),
        ):
            self._start_tour("ai_assistant_mode_phone_back_tour")
        self.assertEqual(self.draft.name, EDITED_DRAFT, "saved as Back left the chat")


class ModeIntroTourCase(HttpCase):
    """The app opened on a new chat in MODE, which links to a page about it, or in PLAIN_MODE."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        engine_cls = type(cls.env["ai.assistant.engine"])
        original_modes = engine_cls._assistant_modes
        original_link = engine_cls._assistant_mode_link
        cls.startClassPatcher(
            patch.object(
                engine_cls,
                "_assistant_modes",
                lambda engine: {**original_modes(engine), MODE.key: MODE, PLAIN_MODE.key: PLAIN_MODE},
            )
        )
        cls.startClassPatcher(
            patch.object(
                engine_cls,
                "_assistant_mode_link",
                lambda engine, assistant_mode: (
                    MODE_LINK if assistant_mode.key == MODE.key else original_link(engine, assistant_mode)
                ),
            )
        )
        cls.owner = new_test_user(
            cls.env, login="test_mode_intro", name="Ivo Intro", groups="base.group_user,base.group_partner_manager"
        )

    def _start_new_chat_tour(self, assistant_mode, tour):
        """`tour` on the app's new chat in `assistant_mode`: the link `_app_url` gives, without a conversation."""
        menu_id = self.env.ref(APP_MENU).id
        self.start_tour(
            f"/web#action={APP_ACTION_TAG}&mode={assistant_mode.key}&menu_id={menu_id}", tour, login=self.owner.login
        )

    def _counts(self):
        return (
            self.env["ai.conversation"].sudo().search_count([("user_id", "=", self.owner.id)]),
            self.env["ai.assistant.exchange"].sudo().search_count([("user_id", "=", self.owner.id)]),
        )


@tagged("post_install", "-at_install")
class TestAiAssistantModeIntroTour(ModeIntroTourCase):
    def test_a_new_chat_in_a_mode_shows_its_intro_and_an_example_only_fills_the_composer(self):
        before = self._counts()
        self._start_new_chat_tour(MODE, "ai_assistant_mode_intro_tour")
        self.assertEqual(self._counts(), before, "picking an example creates no conversation and asks nothing")

    def test_a_new_chat_in_a_mode_without_an_intro_shows_its_name_alone(self):
        self._start_new_chat_tour(PLAIN_MODE, "ai_assistant_mode_plain_tour")


@tagged("post_install", "-at_install")
class TestAiAssistantModeIntroPhoneTour(ModeIntroTourCase):
    browser_size = PHONE_SIZE
    touch_enabled = True

    def test_a_phone_fits_the_intro_and_an_example_only_fills_the_composer(self):
        before = self._counts()
        self._start_new_chat_tour(MODE, "ai_assistant_mode_intro_phone_tour")
        self.assertEqual(self._counts(), before, "picking an example creates no conversation and asks nothing")
