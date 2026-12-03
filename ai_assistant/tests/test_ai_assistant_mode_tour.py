from dataclasses import replace
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

from odoo.tests import HttpCase, new_test_user, tagged

from odoo.addons.ai_assistant.models.ai_assistant_exchange import APP_ACTION_TAG, APP_MENU

from .test_ai_assistant_modes import MODE, MODE_LINK

# Kept in step with ai_assistant_mode_tour.js.
OTHER_DRAFT = "AI Assistant Draft Beta"
UNSENT_QUESTION = "Draft the parts."
PLAIN_MODE = replace(MODE, key="test_plain", label="Test plain", intro="", steps=(), examples=())
# The narrowest common phone: what fits at 360 px fits at 375, both below Odoo's smallest breakpoint.
PHONE_SIZE = "360x732"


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
        self.start_tour(f"{url.path}?{url.query}", tour, login=self.owner.login)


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
    browser_size = PHONE_SIZE
    touch_enabled = True

    def test_a_phone_shows_the_thread_and_the_draft_in_turn(self):
        self._start_tour("ai_assistant_mode_draft_phone_tour")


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
        query = urlencode({"mode": assistant_mode.key, "menu_id": self.env.ref(APP_MENU).id})
        self.start_tour(f"/odoo/action-{APP_ACTION_TAG}?{query}", tour, login=self.owner.login)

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
