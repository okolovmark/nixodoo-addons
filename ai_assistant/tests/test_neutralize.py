import os
from unittest.mock import patch

from odoo.modules.neutralize import get_neutralization_queries
from odoo.tests import TransactionCase, tagged

from odoo.addons.ai_assistant.models.ai_assistant_engine import CLAUDE_KEY_ENV
from odoo.addons.ai_assistant.models.ai_assistant_mode import AssistantMode

BLANKED_KEYS = ("claude_models", "digest_recipients", "incident_emails")
MODE_PREFIX = "ai_assistant_neutralize_test"


@tagged("post_install", "-at_install")
class TestNeutralize(TransactionCase):
    def test_neutralize_blanks_the_claude_models_and_the_mail_recipients(self):
        icp = self.env["ir.config_parameter"].sudo()
        icp.set_param("ai_assistant.claude_models", "claude-sonnet-5-5")
        icp.set_param("ai_assistant.digest_recipients", "ai-review@example.com")
        icp.set_param("ai_assistant.incident_emails", "it@example.com")
        icp.set_param("ai_assistant.max_rows", "150")
        self.env.flush_all()
        for query in get_neutralization_queries(["ai_assistant"]):
            self.env.cr.execute(query)
        self.env.invalidate_all()
        # Odoo 19 caches the parameters apart, in its stable cache.
        self.env.registry.clear_cache("default", "stable")

        for key in BLANKED_KEYS:
            self.assertFalse(icp.get_param(f"ai_assistant.{key}"), key)
            self.assertEqual(
                icp.search_count([("key", "=", f"ai_assistant.{key}")]), 1, "the key stays for re-pointing"
            )
        self.assertEqual(icp.get_param("ai_assistant.max_rows"), "150")
        self.assertFalse(self.env["ai.claude.gateway"]._claude_configured("ai_assistant"))
        self.assertEqual(self.env["ai.assistant.exchange"]._recipients("digest_recipients"), [])

    def test_neutralize_blanks_the_key_variable_every_mode_reads_its_key_by(self):
        icp = self.env["ir.config_parameter"].sudo()
        engine = self.env["ai.assistant.engine"]
        gateway = self.env["ai.claude.gateway"]
        mode = AssistantMode("neutralize_test", "Neutralize test", "A prompt.", settings_prefix=MODE_PREFIX)
        icp.set_param("ai_assistant.claude_key_env", CLAUDE_KEY_ENV)
        icp.set_param(f"{MODE_PREFIX}.claude_models", "claude-haiku-5-5")
        with patch.dict(os.environ, {CLAUDE_KEY_ENV: "sk-ant-test"}):
            self.assertTrue(engine._mode_claude_configured(mode))
            self.env.flush_all()
            for query in get_neutralization_queries(["ai_assistant"]):
                self.env.cr.execute(query)
            self.env.invalidate_all()
            # Odoo 19 caches the parameters apart, in its stable cache.
            self.env.registry.clear_cache("default", "stable")

            self.assertFalse(icp.get_param("ai_assistant.claude_key_env"))
            self.assertEqual(
                icp.search_count([("key", "=", "ai_assistant.claude_key_env")]), 1, "the key stays for re-pointing"
            )
            self.assertEqual(gateway._claude_key("ai_assistant"), "", "no other variable stands in for it")
            self.assertEqual(engine._mode_settings(mode)["claude_models"], ["claude-haiku-5-5"])
            self.assertFalse(engine._mode_claude_configured(mode), "a mode with models of its own has no key")
            engine._seed_claude_key_env()
            self.assertFalse(icp.get_param("ai_assistant.claude_key_env"), "a module update seeds no variable")
