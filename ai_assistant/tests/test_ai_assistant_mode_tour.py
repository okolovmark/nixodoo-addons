from unittest.mock import patch
from urllib.parse import urlsplit

from odoo.tests import HttpCase, new_test_user, tagged

from .test_ai_assistant_modes import MODE

# Kept in step with ai_assistant_mode_tour.js.
OTHER_DRAFT = "AI Assistant Draft Beta"
UNSENT_QUESTION = "Draft the parts."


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
        cls.draft, cls.other_draft = cls.env["res.partner"].create(
            [{"name": "AI Assistant Draft Acme"}, {"name": OTHER_DRAFT}]
        )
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
        cls.env["ai.assistant.exchange"].sudo().create(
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

    def _start_tour(self, tour):
        url = urlsplit(self.conversation._app_url())
        self.start_tour(f"{url.path}#{url.fragment}", tour, login=self.owner.login)


@tagged("post_install", "-at_install")
class TestAiAssistantModeTour(ModeTourCase):
    def test_the_draft_shows_beside_the_thread_and_is_saved_before_the_app_leaves_it(self):
        self._start_tour("ai_assistant_mode_draft_tour")
        self.assertEqual(self.draft.name, "AI Assistant Draft Edited")
        self.assertEqual(self.other_draft.name, f"{OTHER_DRAFT} Edited", "the draft a tool set once the form saved")
        self.assertFalse(
            self.env["ai.assistant.exchange"].search_count([("question", "=", UNSENT_QUESTION)]),
            "a question whose file was removed while it was read is not sent",
        )


@tagged("post_install", "-at_install")
class TestAiAssistantModePhoneTour(ModeTourCase):
    browser_size = "375x667"
    touch_enabled = True

    def test_a_phone_shows_the_thread_and_the_draft_in_turn(self):
        self._start_tour("ai_assistant_mode_draft_phone_tour")
