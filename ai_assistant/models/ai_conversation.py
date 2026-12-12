from textwrap import shorten

from markupsafe import Markup
from psycopg2 import errors as pg_errors
from werkzeug import urls

from odoo import _, api, fields, models
from odoo.exceptions import AccessError, MissingError, UserError
from odoo.tools import format_datetime, plaintext2html
from odoo.tools.sql import index_exists

from odoo.addons.ai_claude.models.ai_claude_gateway import quiet_sql_errors

from .ai_assistant_exchange import (
    APP_ACTION_TAG,
    APP_DRAFT_NOTIFICATION,
    APP_MENU,
    ASK_AI_SUBTYPE,
    ASSISTANT_GROUP,
    ASSISTANT_PARTNER,
    AskAiConversationRace,
)

APP_TITLE_CHARS = 80
APP_LIST_LIMIT = 200
ASK_AI_RECORD_INDEX = "ai_conversation_ask_ai_record_uniq"


class AiConversation(models.Model):
    _inherit = "ai.conversation"

    assistant = fields.Selection(
        selection_add=[("ask_ai", "Ask AI"), ("app", "AI Assistant")],
        ondelete={"ask_ai": "cascade", "app": "cascade"},
    )
    user_id = fields.Many2one("res.users", string="Employee", readonly=True, index="btree_not_null")
    res_model = fields.Char(
        string="Record model",
        readonly=True,
        index=True,
        help="Ask AI: the record asked about. AI Assistant: the screen its latest question was asked from.",
    )
    res_id = fields.Many2oneReference(string="Record ID", model_field="res_model", readonly=True, index=True)
    assistant_exchange_ids = fields.One2many(
        "ai.assistant.exchange", "conversation_id", string="AI Assistant answers", readonly=True
    )
    assistant_mode = fields.Char(
        string="Mode",
        readonly=True,
        index="btree_not_null",
        help="The mode of the AI Assistant app the conversation is in; empty for the app itself.",
    )
    draft_model = fields.Char(readonly=True, help="The model of the draft a mode's tools keep for the conversation.")
    draft_id = fields.Many2oneReference(string="Draft ID", model_field="draft_model", readonly=True)
    not_helpful_count = fields.Integer(
        string="Not helpful",
        compute="_compute_not_helpful_count",
        store=True,
        help="Answers in this conversation that their asker rated thumbs-down.",
    )

    def init(self):
        super().init()
        # One Ask AI conversation per record, shared by every asker.
        if not index_exists(self.env.cr, ASK_AI_RECORD_INDEX):
            self.env.cr.execute(
                "CREATE UNIQUE INDEX %s ON %s (res_model, res_id) WHERE assistant = 'ask_ai'"
                % (ASK_AI_RECORD_INDEX, self._table)
            )

    @api.depends("res_model", "res_id", "assistant_exchange_ids.question")
    def _compute_name(self):
        ask_ai_conversations = self.filtered(lambda conversation: conversation.assistant == "ask_ai")
        app_conversations = self.filtered(lambda conversation: conversation.assistant == "app")
        super(AiConversation, self - ask_ai_conversations - app_conversations)._compute_name()
        for conversation in ask_ai_conversations:
            conversation.name = _("Ask AI: %s") % conversation._ask_ai_record_name()
        for conversation in app_conversations:
            first_question = conversation.assistant_exchange_ids.sorted("id")[:1].question or ""
            conversation.name = shorten(first_question, APP_TITLE_CHARS, placeholder="...") or _("New chat")

    @api.depends("assistant_exchange_ids.cost", "assistant_exchange_ids.model", "assistant_exchange_ids.attempts")
    def _compute_stats(self):
        return super()._compute_stats()

    @api.depends(
        "res_model",
        "res_id",
        "assistant_exchange_ids.answer",
        "assistant_exchange_ids.state",
        "assistant_exchange_ids.is_refused",
        "assistant_exchange_ids.refusal_reason",
        "assistant_exchange_ids.attempts",
        "assistant_exchange_ids.reply_to_id",
    )
    def _compute_transcript(self):
        app_conversations = self.filtered(lambda conversation: conversation.assistant == "app")
        super(AiConversation, self - app_conversations)._compute_transcript()
        bot_name = self.env.ref(ASSISTANT_PARTNER).sudo().name
        header = Markup('<p class="mb-0"><b>%s</b> <small class="text-muted">%s</small></p>%s')
        reply_line = Markup('<p class="text-muted mb-0">%s</p>')
        for conversation in app_conversations:
            blocks = []
            for exchange in conversation.assistant_exchange_ids.sorted("id"):
                date = format_datetime(self.env, exchange.create_date)
                if not exchange.reply_to_id:
                    question_html = plaintext2html(exchange.question or "")
                    blocks.append(header % (conversation.user_id.name or "", date, question_html))
                if exchange.state == "pending":
                    continue
                answer_html = exchange._answer_html()
                if exchange.reply_to_id:
                    asked_date = format_datetime(self.env, exchange._asked_exchange().create_date)
                    answer_html = reply_line % (_("New answer to the question of %s") % asked_date) + answer_html
                blocks.append(header % (bot_name, date, answer_html))
            conversation.transcript = Markup().join(blocks)

    @api.depends("assistant_exchange_ids.feedback")
    def _compute_not_helpful_count(self):
        for conversation in self:
            conversation.not_helpful_count = len(
                conversation.assistant_exchange_ids.filtered(lambda exchange: exchange.feedback == "down")
            )

    def _conversation_exchanges(self):
        self.ensure_one()
        if self.assistant in ("ask_ai", "app"):
            return self.assistant_exchange_ids
        return super()._conversation_exchanges()

    def _transcript_messages(self):
        """The record's Ask AI notes, questions and answers from every asker, oldest first."""
        self.ensure_one()
        if self.assistant != "ask_ai":
            return super()._transcript_messages()
        return (
            self.env["mail.message"]
            .sudo()
            .search(
                [
                    ("model", "=", self.res_model),
                    ("res_id", "=", self.res_id),
                    ("subtype_id", "=", self.env.ref(ASK_AI_SUBTYPE).id),
                ],
                order="id",
            )
        )

    def unlink(self):
        """An AI Assistant conversation goes with its questions and answers: its owner deletes it to forget them.
        Ask AI exchanges stay, as their notes stay on the record."""
        self.browse().check_access("unlink")
        self.check_access("unlink")
        self.sudo().filtered(lambda conversation: conversation.assistant == "app").assistant_exchange_ids.unlink()
        return super().unlink()

    def _get_access_action(self, access_uid=None, force_website=False):
        """A mail's View button takes the owner of an AI Assistant conversation to the app: the form is the
        administrators' review screen. /mail/view follows only a URL or a window action."""
        self.ensure_one()
        if self._opens_in_app(access_uid or self.env.uid):
            return {"type": "ir.actions.act_url", "url": self._app_url(), "target": "self"}
        return super()._get_access_action(access_uid=access_uid, force_website=force_website)

    def app_open_action(self):
        """The app opened on the conversation when it is the current user's own AI Assistant conversation,
        otherwise False, also for one deleted since: the Inbox's link to the conversation then opens its form."""
        self.ensure_one()
        if not self.exists() or not self._opens_in_app(self.env.uid):
            return False
        return {
            "type": "ir.actions.client",
            "tag": APP_ACTION_TAG,
            "name": self._app_action_name(),
            "params": self._app_params(),
        }

    @api.model
    def app_mode(self, mode=False):
        """What the app shows of its `mode`, a key of the engine's `_assistant_modes`, or of the app itself
        without one. AccessError for a mode the employee may not use."""
        assistant_mode = self._app_assistant_mode(mode)
        return {
            "key": self._app_mode_key(assistant_mode),
            "label": assistant_mode.label,
            "intro": assistant_mode.intro,
            "steps": list(assistant_mode.steps),
            "examples": list(assistant_mode.examples),
            "link": self.env["ai.assistant.engine"]._assistant_mode_link(assistant_mode),
            "file_types": list(assistant_mode.file_types),
            "max_file_bytes": assistant_mode.max_file_bytes,
            "report_tools": assistant_mode.report_tools,
            "can_retry": not assistant_mode.fallback,
        }

    @api.model
    def app_conversations(self, conversation_id=False, mode=False):
        """The current employee's AI Assistant conversations in `mode`, or of the app itself without one, the
        latest first, and last `conversation_id` when it is one of theirs too old for the list: a link opens it."""
        assistant_mode = self._app_assistant_mode(mode)
        domain = [
            ("assistant", "=", "app"),
            ("user_id", "=", self.env.uid),
            ("assistant_mode", "=", self._app_mode_key(assistant_mode)),
        ]
        conversations = self.search(domain, limit=APP_LIST_LIMIT)
        if conversation_id and conversation_id not in conversations.ids:
            conversations |= self.search([*domain, ("id", "=", conversation_id)])
        return [conversation._app_summary() for conversation in conversations]

    @api.model
    def app_panel(self, screen=None):
        """What the quick panel opens on `screen` ({"res_model", "res_id"}): the employee's latest
        conversation while its screen is this one, otherwise none, so the next question starts one."""
        res_model, res_id = self._app_screen(screen)
        latest = self.search(
            [("assistant", "=", "app"), ("user_id", "=", self.env.uid), ("assistant_mode", "=", False)], limit=1
        )
        is_same_screen = bool(latest) and (latest.res_model or False, latest.res_id or False) == (res_model, res_id)
        return {
            "conversation": latest._app_summary() if is_same_screen else False,
            "screen_name": self._app_screen_name(res_model, res_id),
        }

    def app_messages(self):
        """The conversation's questions and answers, oldest first."""
        self._app_check(owner=False)
        return [exchange._app_message() for exchange in self.sudo().assistant_exchange_ids.sorted("id")]

    @api.model
    def app_ask(
        self, question, conversation_id=False, screen=None, allowed_company_ids=None, mode=False, attachment=None
    ):
        """Ask the AI Assistant in the app, in the employee's conversation `conversation_id` or in a new one.

        `screen` ({"res_model", "res_id"}) is what the quick panel was opened
        on; from the full page it is None, and the conversation keeps the
        screen of its latest question. `mode` is the app's mode, none for the
        app itself, and `attachment` the {"name", "data"} of a file, its data
        in base64, which the mode must take. Returns the conversation and the
        new message, whose answer a queue job writes.
        """
        user = self.env.user
        if not user.has_group(ASSISTANT_GROUP):
            raise AccessError(_("%s may not use the AI Assistant.") % user.name)
        assistant_mode = self._app_assistant_mode(mode)
        mode_key = self._app_mode_key(assistant_mode)
        Exchange = self.env["ai.assistant.exchange"]
        question = Exchange._clean_question(question)
        file = Exchange._app_file(assistant_mode, attachment)
        if conversation_id:
            conversation = self.browse(conversation_id)
            conversation._app_check(owner=True, mode=mode_key)
            if screen is None:
                screen = {"res_model": conversation.res_model, "res_id": conversation.res_id}
        else:
            conversation = (
                self.sudo()
                .with_context(mail_create_nosubscribe=True, mail_create_nolog=True)
                .create({"assistant": "app", "user_id": user.id, "assistant_mode": mode_key})
            )
        res_model, res_id = self._app_screen(screen)
        conversation.sudo().write({"res_model": res_model, "res_id": res_id})
        exchange = Exchange._app_enqueue(conversation, question, allowed_company_ids, file=file)
        return {"conversation": conversation._app_summary(), "message": exchange._app_message()}

    def app_retry(self, exchange_id):
        """Ask the conversation's latest question again when its mode asks only its first model and that one did
        not answer. Returns the conversation and the new message, whose answer a queue job writes."""
        self._app_check(owner=True)
        exchange = self.sudo().assistant_exchange_ids.filtered(lambda exchange: exchange.id == exchange_id)
        if exchange:
            # Two presses of Retry queue one question: the second waits here for the first to end.
            self.env.cr.execute("SELECT id FROM %s WHERE id = %%s FOR UPDATE" % exchange._table, (exchange.id,))
        if not exchange or not exchange._app_can_retry() or exchange._has_later_question():
            raise UserError(_("This question cannot be retried. Ask it again."))
        attachment = exchange.attachment_id
        retry = self.env["ai.assistant.exchange"]._app_enqueue(
            self,
            exchange.question,
            exchange._asked_company_ids(),
            file=(attachment.name, attachment.raw) if attachment else None,
            retry_of=exchange,
        )
        return {"conversation": self._app_summary(), "message": retry._app_message()}

    def app_feedback(self, exchange_id, feedback):
        """The asker's thumbs-up or thumbs-down on one answer of the conversation; the same one again takes it back."""
        self._app_check(owner=True)
        if feedback not in ("up", "down"):
            raise UserError(_("Rate an answer up or down."))
        exchange = self.sudo().assistant_exchange_ids.filtered(lambda exchange: exchange.id == exchange_id)
        if exchange.user_id != self.env.user:
            raise AccessError(_("Only the employee who asked rates an answer."))
        if exchange.state != "answered":
            raise UserError(_("Only an answer can be rated."))
        exchange.feedback = False if exchange.feedback == feedback else feedback
        return exchange._app_message()

    def _app_check(self, owner, mode=None):
        """Fail unless this is an AI Assistant conversation the current user may read, by the record rules,
        with `owner` one of their own, and with `mode` one in that mode, False for the app itself. One in a mode
        also takes the mode's group."""
        self.ensure_one()
        self.browse().check_access("read")
        self.check_access("read")
        if self.assistant != "app" or (owner and self.user_id != self.env.user):
            raise AccessError(_("This is not one of your AI Assistant conversations."))
        if mode is not None and (self.assistant_mode or False) != mode:
            raise AccessError(_("This conversation is in another mode of the AI Assistant."))
        if self.assistant_mode:
            self._app_assistant_mode(self.assistant_mode)

    @api.model
    def _app_assistant_mode(self, mode):
        """The AssistantMode of the app's `mode`, or of the app itself without one. AccessError for a mode the
        current user may not use, or that the app does not have."""
        engine = self.env["ai.assistant.engine"]
        assistant_mode = engine._assistant_modes().get(mode or "app")
        if not assistant_mode or assistant_mode.key == "record":
            raise AccessError(_("The AI Assistant has no mode %s.") % mode)
        engine._check_mode_access(assistant_mode, self.env.user)
        return assistant_mode

    @api.model
    def _app_mode_key(self, assistant_mode):
        """The value assistant_mode holds for a conversation in `assistant_mode`: False for the app itself."""
        return assistant_mode.key if assistant_mode.key != "app" else False

    def _app_summary(self):
        """The conversation as the app lists it; one in a mode, or with a draft, adds them."""
        self.ensure_one()
        summary = {
            "id": self.id,
            "name": self.name,
            "date_last": self.date_last or self.create_date,
            "res_model": self.res_model or False,
            "res_id": self.res_id or False,
        }
        if self.assistant_mode or self.draft_model:
            summary.update({"mode": self.assistant_mode or False, "draft": self._app_draft()})
        return summary

    def _app_draft(self):
        """The draft a mode's tools keep for the conversation, as the app opens it beside the thread: its model,
        id and name; False without one, or when the current user may not read it."""
        self.ensure_one()
        conversation = self.sudo()
        if conversation.draft_model not in self.env or not conversation.draft_id:
            return False
        draft = self.env[conversation.draft_model].browse(conversation.draft_id).exists()
        try:
            name = draft.display_name
        except AccessError:
            return False
        return {"model": draft._name, "id": draft.id, "name": name} if draft else False

    def _ai_set_draft(self, record):
        """Keep `record` as the conversation's draft, shown beside its thread, and show it in the owner's open
        app. A mode's tool calls it as the employee, on the conversation browsed in the cursor of its own that
        writes the draft and commits: the env the tool is handed writes nothing."""
        self.ensure_one()
        record.ensure_one()
        conversation = self.sudo()
        conversation.write({"draft_model": record._name, "draft_id": record.id})
        self.env["bus.bus"]._sendone(
            conversation.user_id.partner_id,
            APP_DRAFT_NOTIFICATION,
            {"conversation_id": self.id, "draft": self._app_draft()},
        )

    def _app_params(self):
        """The client action's params that open the app on this conversation, in its mode."""
        self.ensure_one()
        params = {"conversation_id": self.id}
        if self.sudo().assistant_mode:
            params["mode"] = self.sudo().assistant_mode
        return params

    def _app_action_name(self):
        """The app's name in the breadcrumb: the label of the conversation's mode, the app's own without one or for
        a mode no module adds any more."""
        self.ensure_one()
        modes = self.env["ai.assistant.engine"]._assistant_modes()
        return (modes.get(self.sudo().assistant_mode) or modes["app"]).label

    def _opens_in_app(self, uid):
        self.ensure_one()
        conversation = self.sudo()
        return conversation.assistant == "app" and conversation.user_id.id == uid

    def _app_url(self):
        """The link that opens the AI Assistant app on this conversation, as Odoo 18's web client reads one:
        the client action by its tag, its params and the app's menu in the query."""
        self.ensure_one()
        params = {**self._app_params(), "menu_id": self.env.ref(APP_MENU).id}
        query = "&".join("%s=%s" % (key, urls.url_quote(str(value))) for key, value in params.items())
        return "%s/odoo/action-%s?%s" % (self.get_base_url(), APP_ACTION_TAG, query)

    @api.model
    def _app_screen(self, screen):
        """(res_model, res_id) of a screen the web client sent, False for what it does not name."""
        screen = screen or {}
        res_model = screen.get("res_model") or False
        if res_model not in self.env:
            return False, False
        res_id = screen.get("res_id")
        return res_model, res_id if isinstance(res_id, int) and res_id > 0 else False

    @api.model
    def _app_screen_name(self, res_model, res_id):
        """The screen as the employee sees it: the model, and the record's name when they may read it."""
        if not res_model:
            return False
        model_name = self.env["ir.model"]._get(res_model).name
        if not res_id:
            return model_name
        try:
            record_name = self.env[res_model].browse(res_id).display_name
        except (AccessError, MissingError):
            return model_name
        return f"{model_name}: {record_name}" if record_name else model_name

    def _ask_ai_record_name(self):
        self.ensure_one()
        if self.res_model not in self.env:
            return f"{self.res_model} {self.res_id}"
        record = self.env[self.res_model].sudo().browse(self.res_id).exists()
        return record.display_name if record else f"{self.env[self.res_model]._description} {self.res_id}"

    @api.model
    def _for_ask_ai(self, res_model, res_id):
        """The record's Ask AI conversation, one for every asker, created with its first question.

        A concurrent first question on the record loses on the unique index.
        The winner committed after this transaction's snapshot, so only a new
        cursor sees it: AskAiConversationRace is raised, the violation rolled
        back to a savepoint, for the caller to retry there.
        """
        Conversation = self.sudo()
        conversation = Conversation.search(
            [("assistant", "=", "ask_ai"), ("res_model", "=", res_model), ("res_id", "=", res_id)], limit=1
        )
        if conversation:
            return conversation
        try:
            with quiet_sql_errors(pg_errors.UniqueViolation), self.env.cr.savepoint():
                return Conversation.with_context(mail_create_nosubscribe=True, mail_create_nolog=True).create(
                    {"assistant": "ask_ai", "res_model": res_model, "res_id": res_id}
                )
        except pg_errors.UniqueViolation as error:
            raise AskAiConversationRace() from error
