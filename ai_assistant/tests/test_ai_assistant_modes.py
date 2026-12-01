import base64
import time
from unittest.mock import patch

from odoo import Command
from odoo.exceptions import AccessError, UserError
from odoo.tests import tagged

from odoo.addons.ai_assistant.models.ai_assistant_engine import (
    ASSISTANT_SYSTEM_PROMPT,
    MODE_BREAKER_PREFIX,
    MODE_PROMPTS,
)
from odoo.addons.ai_assistant.models.ai_assistant_exchange import APP_DRAFT_NOTIFICATION
from odoo.addons.ai_assistant.models.ai_assistant_mode import AssistantMode
from odoo.addons.ai_assistant.models.ai_assistant_tools import ASSISTANT_PREFIX, REPORT_TOOL_NAMES, TOOL_NAMES
from odoo.addons.ai_claude.models.ai_claude_gateway import claude_cost
from odoo.addons.queue_job.tests.common import trap_jobs

from .test_ai_assistant_app import AppCase
from .test_ai_assistant_engine import api_timeout, claude_turn, text, tool_use

SERVER_TOOL = {"type": "web_search_20250305", "name": "web_search", "max_uses": 1}
MODE = AssistantMode(
    key="test_drafting",
    label="Test drafting",
    prompt="This question is asked in the test drafting mode.",
    group="base.group_partner_manager",
    tools_model="ai.assistant.tools",
    server_tools=(SERVER_TOOL,),
    file_types=(".csv", ".pdf"),
    max_file_bytes=100,
    settings_prefix="ai_assistant_test_drafting",
    defaults={"claude_models": "claude-opus-5-5,claude-haiku-5-5", "claude_max_tokens": 4000},
    fallback=False,
)
MODE_TOOL = {
    "name": "draft_read_file",
    "description": "The question's file.",
    "input_schema": {"type": "object", "properties": {"sheet": {"type": "string"}}, "required": []},
}
ENGINE_LOGGER = "odoo.addons.ai_assistant.models.ai_assistant_engine"
FILE_TEXT = "part,quantity\nscrew,4\n"
PREPARED = "The draft has 0 lines."
PDF_BLOCKS = [{"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": "JVBERi0x"}}]


def csv_file(content=FILE_TEXT, name="parts.csv"):
    return {"name": name, "data": base64.b64encode(content.encode()).decode()}


class ModeCase(AppCase):
    """MODE registered beside the AI Assistant's own, its tools model ai.assistant.tools."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.employee.groups_id = [Command.link(cls.env.ref(MODE.group).id)]

    def setUp(self):
        super().setUp()
        engine_cls = type(self.env["ai.assistant.engine"])
        original_modes = engine_cls._assistant_modes
        self.startPatcher(
            patch.object(engine_cls, "_assistant_modes", lambda engine: {**original_modes(engine), MODE.key: MODE})
        )
        self.tool_calls = []
        self.tool_payload = None
        self.prepared_exchanges = []
        tools_cls = type(self.env["ai.assistant.tools"])
        for name, method in (
            ("_ai_tool_definitions", lambda tools: [MODE_TOOL]),
            ("_ai_tool_call", lambda tools, name, arguments: self._mode_tool_call(tools, name, arguments)),
            ("_ai_mode_prepare", lambda tools, exchange: self._mode_prepare(tools, exchange)),
        ):
            self.startPatcher(patch.object(tools_cls, name, method, create=True))

    def _mode_tool_call(self, tools, name, arguments):
        exchange = tools.env["ai.assistant.exchange"].browse(tools.env.context["ai_assistant_exchange_id"]).sudo()
        self.assertEqual(exchange.user_id, tools.env.user, "the tool runs as the asker")
        self.tool_calls.append((tools.env.uid, tools.env.su, name, arguments))
        if self.tool_payload is not None:
            return self.tool_payload, 1
        return exchange.attachment_id.raw.decode(), 1

    def _mode_prepare(self, tools, exchange):
        self.prepared_exchanges.append((tools.env.uid, exchange))
        return PREPARED

    def _mode_ask(self, question="Draft it.", user=None, conversation=None, attachment=None, mode=MODE.key):
        """(conversation, exchange, trap) of one question in a mode, its answer job trapped."""
        with trap_jobs() as trap:
            result = (
                self.env["ai.conversation"]
                .with_user(user or self.employee)
                .app_ask(
                    question,
                    conversation_id=conversation.id if conversation else False,
                    allowed_company_ids=self.company.ids,
                    mode=mode,
                    attachment=attachment,
                )
            )
        self.env.flush_all()
        return (
            self.env["ai.conversation"].browse(result["conversation"]["id"]),
            self.env["ai.assistant.exchange"].browse(result["message"]["id"]),
            trap,
        )

    def _counts(self):
        return (
            self.env["ai.conversation"].sudo().search_count([("assistant", "=", "app")]),
            self.env["ai.assistant.exchange"].sudo().search_count([]),
            self.env["ir.attachment"].sudo().search_count([("res_model", "=", "ai.assistant.exchange")]),
        )


@tagged("post_install", "-at_install")
class TestAiAssistantModes(ModeCase):
    def test_a_mode_s_prompt_tools_file_and_first_model_reach_claude(self):
        conversation, exchange, trap = self._mode_ask(attachment=csv_file())
        self.assertEqual((conversation.assistant_mode, exchange.assistant_mode), (MODE.key, MODE.key))
        self.assertEqual(exchange.attachment_id.raw.decode(), FILE_TEXT)
        self.assertEqual(
            (exchange.attachment_id.res_model, exchange.attachment_id.res_id), ("ai.assistant.exchange", exchange.id)
        )
        lookup = claude_turn([tool_use("draft_read_file", {"sheet": "Parts"})], "tool_use")
        with self._claude(lookup, claude_turn([text("Drafted.")], "end_turn")) as claude:
            trap.perform_enqueued_jobs()

        first, second = claude.create.call_args_list
        request = first.kwargs
        self.assertEqual(request["model"], "claude-opus-5-5", "the mode's first model, not the AI Assistant's")
        self.assertEqual(request["max_tokens"], 4000, "the mode's default")
        self.assertEqual(request["system"][0]["text"], self.env["ai.assistant.engine"]._system_prompt(MODE.key))
        self.assertTrue(request["system"][0]["text"].endswith(f"\n\n{MODE.prompt}"))
        self.assertEqual(request["tools"][0], SERVER_TOOL, "the server tool comes first")
        self.assertEqual(
            [tool["name"] for tool in request["tools"][1:]], [*TOOL_NAMES, "draft_read_file"], "no report tools"
        )
        self.assertEqual(request["tools"][-1]["cache_control"], {"type": "ephemeral"}, "on the last function tool")
        question = request["messages"][-1]["content"]
        self.assertIn(
            f"File attached to the question: parts.csv, {len(FILE_TEXT)} bytes\n{PREPARED}\n</context>", question
        )
        self.assertEqual(self.prepared_exchanges, [(self.employee.id, exchange)], "prepared as the employee")
        self.assertEqual(self.tool_calls, [(self.employee.id, False, "draft_read_file", {"sheet": "Parts"})])
        [result] = second.kwargs["messages"][-1]["content"]
        self.assertEqual((result["content"], result["is_error"]), (FILE_TEXT, False), "the file reached the tool")

        exchange.invalidate_recordset()
        self.assertEqual(
            (exchange.state, exchange.answer, exchange.provider, exchange.model),
            ("answered", "Drafted.", "claude", "claude-opus-5-5"),
        )
        call_usage = {"input_tokens": 1000, "output_tokens": 100, "cache_read_tokens": 0, "cache_write_tokens": 0}
        self.assertAlmostEqual(exchange.cost, 2 * claude_cost("claude-opus-5-5", call_usage))
        self.assertEqual(conversation.cost, exchange.cost, "logged as an app question is")
        log = self.env["ai.assistant.tool.call"].search([("exchange_id", "=", exchange.id)])
        self.assertEqual((log.tool, log.outcome, log.row_count), ("draft_read_file", "ok", 1))

    def test_the_mode_s_parameters_replace_its_defaults(self):
        icp = self.env["ir.config_parameter"].sudo()
        icp.set_param(f"{ASSISTANT_PREFIX}.claude_timeout_seconds", "120")
        icp.set_param(f"{ASSISTANT_PREFIX}.claude_tool_budget_seconds", "300")
        icp.set_param(f"{MODE.settings_prefix}.claude_models", "claude-sonnet-5-5")
        icp.set_param(f"{MODE.settings_prefix}.claude_effort", "high")
        icp.set_param(f"{MODE.settings_prefix}.claude_max_tool_rounds", "3")
        settings = self.env["ai.assistant.engine"]._mode_settings(MODE)
        self.assertEqual(
            settings,
            {
                "claude_models": ["claude-sonnet-5-5"],
                "claude_effort": "high",
                "claude_max_tokens": 4000,
                "claude_timeout_seconds": 120,
                "claude_max_tool_rounds": 3,
                "claude_tool_budget_seconds": 300,
            },
            "a parameter, else the mode's default, else the AI Assistant's own",
        )

    def test_record_and_app_requests_are_unchanged_and_offer_no_mode_tool(self):
        engine = self.env["ai.assistant.engine"]
        for mode, tool_names in (("record", TOOL_NAMES), ("app", TOOL_NAMES + REPORT_TOOL_NAMES)):
            with self.subTest(mode), self._claude(claude_turn([text("Belgium.")], "end_turn")) as claude:
                engine._answer(self.employee, "Where?", mode=mode, history_turns=[])
                request = claude.create.call_args.kwargs
                self.assertEqual(tuple(tool["name"] for tool in request["tools"]), tool_names)
                self.assertEqual(
                    request["system"][0]["text"],
                    "%s\n\n%s" % (ASSISTANT_SYSTEM_PROMPT % engine._system_prompt_parts(), MODE_PROMPTS[mode]),
                )
                self.assertEqual(request["model"], "claude-sonnet-5-5")
                self.assertNotIn("File attached", request["messages"][-1]["content"])
        self.assertFalse(self.prepared_exchanges, "only a mode with a tools model prepares")

    def test_a_file_the_mode_refuses_is_refused_before_anything_is_created(self):
        before = self._counts()
        for label, attachment, mode, message in (
            ("too big", csv_file("x" * 101), MODE.key, "larger than the 100.00 bytes that Test drafting takes"),
            ("wrong type", csv_file(name="parts.xlsx"), MODE.key, "Attach a file of type .csv, .pdf"),
            ("not base64", {"name": "parts.csv", "data": "not base64!"}, MODE.key, "could not be read"),
            ("plain app", csv_file(), False, "AI Assistant takes no files"),
        ):
            with self.subTest(label), self.assertRaisesRegex(UserError, message), trap_jobs() as trap:
                self._mode_ask(attachment=attachment, mode=mode)
            trap.assert_jobs_count(0)
        self.assertEqual(self._counts(), before)
        _conversation, exchange, _trap = self._mode_ask(attachment=csv_file("x" * 100, name="PARTS.CSV"))
        self.assertTrue(exchange.attachment_id, "up to the limit, the extension in any case")

    def test_a_user_outside_the_mode_s_group_reaches_nothing_of_it(self):
        self.assertFalse(self.hr_officer.has_group(MODE.group))
        before = self._counts()
        Conversation = self.env["ai.conversation"].with_user(self.hr_officer)
        with self.assertRaises(AccessError), trap_jobs() as trap:
            self._mode_ask(user=self.hr_officer)
        trap.assert_jobs_count(0)
        self.assertEqual(self._counts(), before)
        for method, kwargs in (("app_mode", {"mode": MODE.key}), ("app_conversations", {"mode": MODE.key})):
            with self.subTest(method), self.assertRaises(AccessError):
                getattr(Conversation, method)(**kwargs)
        with self.assertRaises(AccessError):
            Conversation.app_mode("record")
        with self.assertRaises(AccessError):
            self.env["ai.assistant.engine"]._answer(self.hr_officer, "Draft it.", mode=MODE.key, history_turns=[])
        self.assertEqual(Conversation.app_mode()["key"], False, "the app itself stays open to them")

    def test_conversations_are_listed_by_mode_and_continued_only_in_theirs(self):
        plain, _exchange, _trap = self._app_ask()
        in_mode, _exchange, _trap = self._mode_ask()
        Conversation = self.env["ai.conversation"].with_user(self.employee)
        self.assertEqual([row["id"] for row in Conversation.app_conversations(mode=MODE.key)], in_mode.ids)
        self.assertEqual([row["id"] for row in Conversation.app_conversations()], plain.ids)
        self.assertEqual(
            Conversation.app_panel(None)["conversation"]["id"], plain.id, "the quick panel continues the app's own"
        )
        for conversation, mode in ((in_mode, False), (plain, MODE.key)):
            with self.subTest(mode=mode), self.assertRaises(AccessError):
                self._mode_ask(conversation=conversation, mode=mode)
        self.assertEqual(
            Conversation.app_mode(MODE.key),
            {
                "key": MODE.key,
                "label": "Test drafting",
                "file_types": [".csv", ".pdf"],
                "max_file_bytes": 100,
                "report_tools": False,
                "can_retry": True,
            },
        )
        self.assertIn(f"&mode={MODE.key}&", in_mode._app_url())
        self.assertEqual(in_mode.with_user(self.employee).app_open_action()["params"]["mode"], MODE.key)

    def test_an_unanswered_question_of_a_mode_without_fallback_is_retried(self):
        conversation, exchange, trap = self._mode_ask(attachment=csv_file())
        with self._claude(api_timeout()) as claude:
            trap.perform_enqueued_jobs()
        self.assertEqual([call.kwargs["model"] for call in claude.create.call_args_list], ["claude-opus-5-5"])
        exchange.invalidate_recordset()
        self.assertEqual(exchange.state, "unavailable")
        message = exchange._app_message()
        self.assertEqual(
            (message["can_retry"], message["retry_of_id"], message["attachment"]),
            (True, False, {"id": exchange.attachment_id.id, "name": "parts.csv"}),
        )

        as_employee = conversation.with_user(self.employee)
        with trap_jobs() as trap:
            result = as_employee.app_retry(exchange.id)
        retry = self.env["ai.assistant.exchange"].browse(result["message"]["id"])
        self.assertEqual(
            (retry.question, retry.assistant_mode, retry.retry_of_id, retry.attachment_id.raw.decode()),
            (exchange.question, MODE.key, exchange, FILE_TEXT),
        )
        self.assertNotEqual(retry.attachment_id, exchange.attachment_id, "each question keeps its own file")
        self.assertFalse(exchange._app_message()["can_retry"], "no longer the latest question")
        with self.assertRaisesRegex(UserError, "cannot be retried"):
            as_employee.app_retry(exchange.id)
        with self._claude(claude_turn([text("Drafted.")], "end_turn")):
            trap.perform_enqueued_jobs()
        retry.invalidate_recordset()
        self.assertEqual((retry.state, retry.answer), ("answered", "Drafted."))
        self.assertEqual(retry._app_message()["retry_of_id"], exchange.id)
        with self.assertRaisesRegex(UserError, "cannot be retried"):
            as_employee.app_retry(retry.id)
        with self.assertRaises(AccessError):
            conversation.with_user(self.colleague).app_retry(exchange.id)

    def test_only_a_mode_without_fallback_retries(self):
        plain, exchange, trap = self._app_ask()
        with self._claude(api_timeout(), api_timeout()):
            trap.perform_enqueued_jobs()
        exchange.invalidate_recordset()
        self.assertEqual(exchange.state, "unavailable")
        self.assertNotIn("can_retry", exchange._app_message(), "the app itself answers as before")
        self.assertFalse(exchange._app_can_retry())
        with self.assertRaisesRegex(UserError, "cannot be retried"):
            plain.with_user(self.employee).app_retry(exchange.id)

    def test_set_draft_shows_the_draft_in_the_summary_and_over_the_bus(self):
        conversation, _exchange, _trap = self._mode_ask()
        self.assertEqual(conversation._app_summary()["draft"], False)
        conversation.with_user(self.employee)._ai_set_draft(self.partner.with_user(self.employee))
        draft = {"model": "res.partner", "id": self.partner.id, "name": "AI Assistant Acme"}
        summary = conversation.with_user(self.employee)._app_summary()
        self.assertEqual((summary["mode"], summary["draft"]), (MODE.key, draft))
        self.assertEqual(
            self._bus_payloads(self.employee.partner_id, APP_DRAFT_NOTIFICATION),
            [{"conversation_id": conversation.id, "draft": draft}],
        )
        self.partner.unlink()
        self.assertFalse(conversation._app_summary()["draft"], "a draft deleted since is none")

    def test_a_list_payload_reaches_the_api_as_it_is(self):
        self.tool_payload = PDF_BLOCKS
        _conversation, exchange, trap = self._mode_ask()
        lookup = claude_turn([tool_use("draft_read_file", {})], "tool_use")
        with self._claude(lookup, claude_turn([text("Read.")], "end_turn")) as claude:
            trap.perform_enqueued_jobs()
        [result] = claude.create.call_args_list[1].kwargs["messages"][-1]["content"]
        self.assertEqual(result["content"], PDF_BLOCKS)
        log = self.env["ai.assistant.tool.call"].search([("exchange_id", "=", exchange.id)])
        self.assertEqual((log.outcome, log.error), ("ok", False), "the log keeps nothing of the document")

    def test_a_failed_preparation_is_told_in_the_context(self):
        tools_cls = type(self.env["ai.assistant.tools"])

        def refuse(tools, exchange):
            raise UserError("The file has no parts sheet.")

        for prepare, expected, level in (
            (refuse, "Preparing this question failed; tell the employee why: The file has no parts sheet.", "INFO"),
            (lambda tools, exchange: 1 / 0, "failed; tell the employee why: an unexpected error", "ERROR"),
        ):
            with (
                self.subTest(expected),
                patch.object(tools_cls, "_ai_mode_prepare", prepare, create=True),
                self._claude(claude_turn([text("Sorry.")], "end_turn")) as claude,
                self.assertLogs(ENGINE_LOGGER, "INFO") as logs,
            ):
                outcome = self.env["ai.assistant.engine"]._answer(
                    self.employee, "Draft it.", mode=MODE.key, history_turns=[]
                )
            self.assertEqual(outcome.answer, "Sorry.", "the question is still answered")
            self.assertIn(expected, claude.create.call_args.kwargs["messages"][-1]["content"])
            self.assertEqual([record.levelname for record in logs.records], [level])

    def test_a_mode_counts_its_models_on_a_breaker_of_its_own(self):
        icp = self.env["ir.config_parameter"].sudo()
        mode_prefix = MODE_BREAKER_PREFIX % MODE.key
        engine = self.env["ai.assistant.engine"]
        with self._claude(api_timeout()):
            engine._answer(self.employee, "Draft it.", mode=MODE.key, history_turns=[])
        self.assertEqual(icp.get_param(f"{mode_prefix}.claude_consecutive_failures"), "1")
        self.assertEqual(icp.get_param(f"{ASSISTANT_PREFIX}.claude_consecutive_failures"), "0")

        icp.set_param(f"{mode_prefix}.claude_circuit_open_until", str(time.time() + 300))
        with self._claude(claude_turn([text("Belgium.")], "end_turn")) as claude:
            self.assertEqual(engine._answer(self.employee, "Where?", mode="app", history_turns=[]).answer, "Belgium.")
            self.assertEqual(
                engine._answer(self.employee, "Draft it.", mode=MODE.key, history_turns=[]).trace(),
                "Claude: circuit_open",
            )
        claude.create.assert_called_once()

        icp.set_param(f"{mode_prefix}.claude_circuit_open_until", "0")
        icp.set_param(f"{ASSISTANT_PREFIX}.claude_circuit_open_until", str(time.time() + 300))
        with self._claude(claude_turn([text("Drafted.")], "end_turn")):
            outcome = engine._answer(self.employee, "Draft it.", mode=MODE.key, history_turns=[])
        self.assertEqual(outcome.answer, "Drafted.", "the AI Assistant's open breaker is not the mode's")
