from contextlib import contextmanager
from unittest.mock import patch
from urllib.parse import urlsplit

from odoo.exceptions import MissingError, UserError
from odoo.tests import HttpCase, new_test_user, tagged

from .test_ai_assistant_modes import MODE

# Kept in step with ai_assistant_mode_tour.js.
DRAFT = "AI Assistant Draft Acme"
OTHER_DRAFT = "AI Assistant Draft Beta"
SENT_DRAFT = "AI Assistant Draft Sent"
SENT_QUESTION = "Price the draft."
SAVING_DRAFT = "AI Assistant Draft Saving"
NEXT_QUESTION = "Then ship it."
RETRIED_DRAFT = "AI Assistant Draft Retried"
TAKEN_DRAFT = "AI Assistant Draft Taken"
KEPT_DRAFT = "AI Assistant Draft Kept"
UNREADABLE_DRAFT = "AI Assistant Draft Unreadable"
TYPED_DRAFT = "AI Assistant Draft Typed"
FIXED_DRAFT = "AI Assistant Draft Fixed"
PRESSED_DRAFT = "AI Assistant Draft Pressed"
DRAFT_BUTTON = "action_ai_assistant_tour_button"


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

        with patch.object(partner_cls, "write", refuse_taken_name):
            yield


@tagged("post_install", "-at_install")
class TestAiAssistantModeTour(ModeTourCase):
    def test_the_draft_shows_beside_the_thread_and_is_saved_before_the_app_leaves_it(self):
        self._start_tour("ai_assistant_mode_draft_tour")
        self.assertEqual(self.draft.name, "AI Assistant Draft Edited")
        self.assertEqual(self.other_draft.name, f"{OTHER_DRAFT} Edited", "the draft a tool set once the form saved")

    def test_a_question_is_sent_once_the_draft_is_saved_and_a_reloading_draft_takes_no_input(self):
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

    def test_a_question_sent_while_the_draft_saves_for_a_reload_waits_for_that_save_and_saves_it_no_second_time(self):
        with self._refusing_taken_name():
            self._start_tour("ai_assistant_mode_send_while_reloading_tour")
        self.assertEqual(self.draft.name, DRAFT)
        self.assertFalse(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]),
            "a question whose draft could not be saved is not sent",
        )

    def test_a_file_removed_while_the_draft_saves_for_a_reload_stops_the_question_and_one_attached_stays(self):
        self._start_tour("ai_assistant_mode_file_while_reloading_tour")
        self.assertEqual(self.draft.name, TYPED_DRAFT)
        sent = self.env["ai.assistant.exchange"].search([("question", "=", SENT_QUESTION)])
        self.assertEqual(len(sent), 1, "not sent while its file was removed, sent once without it")
        self.assertFalse(sent.attachment_id, "sent without the file attached after it was sent")

    def test_a_reload_while_a_question_is_sent_takes_that_question_s_save_the_draft_taking_no_input_meanwhile(self):
        self._start_tour("ai_assistant_mode_reload_while_sending_tour")
        self.assertEqual(self.draft.name, SAVING_DRAFT, "saved once, by the question's save")
        self.assertEqual(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]), 1, "sent once"
        )

    def test_once_a_save_succeeds_the_draft_shows_the_draft_a_failed_save_kept_and_takes_no_input_meanwhile(self):
        with self._refusing_taken_name():
            self._start_tour("ai_assistant_mode_kept_draft_tour")
        self.assertEqual(self.draft.name, FIXED_DRAFT, "saved when the question was sent")
        self.assertEqual(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]), 1, "sent once"
        )

    def test_a_button_of_the_draft_saves_it_as_the_pane_s_saves_do_taking_no_input_until_the_kept_draft_shows(self):
        partner_cls = type(self.env["res.partner"])
        pressed_names = []
        with (
            self._refusing_taken_name(),
            patch.object(
                partner_cls, DRAFT_BUTTON, lambda records: pressed_names.extend(records.mapped("name")), create=True
            ),
        ):
            self.env["ir.ui.view"].create(
                {
                    "name": "res.partner.form.ai_assistant_tour_button",
                    "model": "res.partner",
                    "inherit_id": self.env.ref("base.view_partner_form").id,
                    "arch": f"""
                        <xpath expr="//sheet" position="before">
                            <header><button name="{DRAFT_BUTTON}" type="object" string="Press"/></header>
                        </xpath>
                    """,
                }
            )
            self._start_tour("ai_assistant_mode_button_tour")
        self.assertEqual(self.draft.name, PRESSED_DRAFT, "saved by the button")
        self.assertEqual(pressed_names, [PRESSED_DRAFT], "the button ran once, on the draft as saved")

    def test_a_reload_whose_save_throws_or_whose_draft_fails_to_load_leaves_the_pane_taking_input(self):
        partner_cls = type(self.env["res.partner"])
        read = partner_cls.read
        unreadable = self.env["res.partner"].create({"name": UNREADABLE_DRAFT})

        def refuse_unreadable(records, *args, **kwargs):
            if unreadable.id in records.ids:
                raise MissingError("This draft cannot be read.")
            return read(records, *args, **kwargs)

        with patch.object(partner_cls, "read", refuse_unreadable):
            self._start_tour("ai_assistant_mode_draft_fails_tour")
        self.assertEqual(self.draft.name, KEPT_DRAFT, "saved by the reload whose draft failed to load")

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
    browser_size = "375x667"
    touch_enabled = True

    def test_a_phone_shows_the_thread_and_the_draft_in_turn(self):
        self._start_tour("ai_assistant_mode_draft_phone_tour")
        self.assertFalse(
            self.env["ai.assistant.exchange"].search_count([("question", "=", SENT_QUESTION)]),
            "a question whose draft cannot be saved is not sent",
        )
