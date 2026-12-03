import {
    Component,
    markup,
    onMounted,
    onPatched,
    onWillDestroy,
    onWillStart,
    onWillUpdateProps,
    proxy,
    signal,
    t,
    usePlugin,
    useProps,
    useScope,
} from "@odoo/owl";
import { BusPlugin } from "@bus/services/bus_plugin";
import { deserializeDateTime, formatDate } from "@web/core/l10n/dates";
import { _t } from "@web/core/l10n/translation";
import { ConnectionLostError } from "@web/core/network/rpc";
import { user } from "@web/core/user";
import { humanSize } from "@web/core/utils/binary";
import { useService } from "@web/core/utils/hooks";
import { getDataURLFromFile } from "@web/core/utils/urls";

export const APP_ANSWER_NOTIFICATION = "ai_assistant/app_answer";
export const APP_DRAFT_NOTIFICATION = "ai_assistant/app_draft";

/**
 * One AI Assistant conversation: its questions and answers and the composer.
 * Without a conversation it is a new chat, which the first question creates.
 * Answers arrive from a queue job; the bus carries each one once it is written.
 * In a mode that takes files the composer attaches one to the question, and
 * an answer its only model did not give may be retried.
 */
export class AiAssistantThread extends Component {
    static template = "ai_assistant.AiAssistantThread";

    props = useProps({
        conversationId: t.or([t.number(), t.literal(false)]),
        // Counted up by the parent each time the employee opens a conversation or a new chat: a question sent on an
        // earlier visit leaves this one as it is.
        visit: t.number(),
        // Whether the employee is still on that visit and not on their way to another chat; without it, the visit
        // alone.
        isOnVisit: t.function().optional(),
        // The open conversation's name, empty for a new chat.
        conversationName: t.string().optional(),
        // What the quick panel was opened on; the full page has none.
        screen: t.object().optional(),
        // The app's mode, as app_mode returns it; the quick panel is the app itself.
        mode: t.object().optional(),
        // Called with the conversation a question went to and the visit it was asked on.
        onAsked: t.function(),
        onOpenReport: t.function(),
        // Saves the mode's draft before a question is sent or retried, whose tools read it as stored; false keeps
        // the question unasked.
        beforeSend: t.function().optional(),
    });
    messagesRef = signal.ref();
    composerRef = signal.ref();
    fileInputRef = signal.ref();

    setup() {
        this.orm = useService("orm");
        this.ui = useService("ui");
        this.notification = useService("notification");
        this.state = proxy({ messages: [], draft: "", fileName: "", isSending: false });
        // The chosen File stays out of the proxy: FileReader reads no proxy.
        this.file = null;
        // The answers the bus carried, by message id: one may arrive before the app_ask or app_messages
        // response that still holds its question as pending.
        this.answers = new Map();
        this.scrolledTo = null;
        this.focusedConversationId = null;
        // The last question that failed where it was asked, kept in the composer: see the onWillDestroy below.
        this.failedAsk = null;
        this.scope = useScope();

        onWillStart(() => this.load(this.props.conversationId));
        // A parent render that another one overtakes calls this again with the props it had: the
        // conversation already loading is not fetched twice.
        onWillUpdateProps((nextProps) => {
            if (nextProps.conversationId !== this.loading.conversationId) {
                return this.load(nextProps.conversationId);
            }
            return this.loading.promise;
        });
        const unsubscribe = usePlugin(BusPlugin).subscribe(APP_ANSWER_NOTIFICATION, (payload) =>
            this.onAnswer(payload)
        );
        onWillDestroy(unsubscribe);
        // The composer goes with the thread: a failed question still in it would be lost without a word.
        onWillDestroy(() => {
            if (this.failedAsk && this.state.draft === this.failedAsk.question) {
                this.notifyNotSent(this.failedAsk, { isGone: true });
            }
        });
        onMounted(() => this.afterRender());
        onPatched(() => this.afterRender());
    }

    load(conversationId) {
        const promise = (
            conversationId
                ? this.orm.call("ai.conversation", "app_messages", [[conversationId]])
                : Promise.resolve([])
        ).then(
            (messages) => {
                // Only the latest load shows: an earlier one may answer last.
                if (this.loading.promise === promise) {
                    this.state.messages = messages.map((message) => this.latest(message));
                }
            },
            (error) => {
                // The next render loads it again: a network failure may have passed by then.
                if (this.loading.promise === promise) {
                    this.loading = {};
                }
                throw error;
            }
        );
        this.loading = { conversationId, promise };
        return promise;
    }

    onAnswer({ conversation_id, message }) {
        this.answers.set(message.id, message);
        if (conversation_id === this.props.conversationId) {
            this.showMessage(message);
        }
    }

    /** Keep the last message in view, and the composer focused on a new conversation. */
    afterRender() {
        const scrollKey = `${this.state.messages.length}/${this.isWaiting}`;
        const messagesEl = this.messagesRef();
        if (messagesEl && scrollKey !== this.scrolledTo) {
            this.scrolledTo = scrollKey;
            messagesEl.scrollTop = messagesEl.scrollHeight;
        }
        // On a phone a focused composer opens the keyboard over the answers.
        if (this.props.conversationId !== this.focusedConversationId) {
            this.focusedConversationId = this.props.conversationId;
            if (!this.ui.isSmall) {
                this.composerRef()?.focus();
            }
        }
    }

    /** The message, or the answer the bus already carried for it while it is pending. */
    latest(message) {
        return message.state === "pending" ? this.answers.get(message.id) || message : message;
    }

    /**
     * Insert the message or replace its pending copy, never an answer with a
     * pending copy. An answer comes as the bus carries it, not reloaded: an
     * employee refused when the answer job ran may no longer read the
     * conversation.
     */
    showMessage(message) {
        const latestMessage = this.latest(message);
        const index = this.state.messages.findIndex(({ id }) => id === message.id);
        if (index === -1) {
            this.state.messages.push(latestMessage);
        } else if (latestMessage.state !== "pending") {
            this.state.messages[index] = latestMessage;
        }
    }

    get isWaiting() {
        return this.state.isSending || this.state.messages.at(-1)?.state === "pending";
    }

    get canSend() {
        return Boolean(this.state.draft.trim()) && !this.isWaiting;
    }

    get modeKey() {
        return this.props.mode?.key || false;
    }

    get fileTypes() {
        return this.props.mode?.file_types || [];
    }

    get placeholder() {
        return this.modeKey ? _t("Ask %(mode)s", { mode: this.props.mode.label }) : _t("Ask the AI Assistant");
    }

    onFileChange(ev) {
        const [file] = ev.target.files;
        ev.target.value = "";
        if (!file) {
            return;
        }
        const refusal = this.fileRefusal(file);
        if (refusal) {
            this.notification.add(refusal, { type: "danger" });
            return;
        }
        this.file = file;
        this.state.fileName = file.name;
    }

    /** Why the mode refuses `file`, as the server would; false for a file it takes. The picker's accept
     * filter is a hint only: a drop or "All files" passes it. */
    fileRefusal(file) {
        const { label, max_file_bytes } = this.props.mode;
        const extension = file.name.includes(".") ? `.${file.name.split(".").pop().toLowerCase()}` : "";
        if (!this.fileTypes.includes(extension)) {
            return _t(
                "The file %(name)s has a type that %(mode)s does not read. Attach a file of type %(types)s.",
                { name: file.name, mode: label, types: this.fileTypes.join(", ") }
            );
        }
        if (file.size > max_file_bytes) {
            return _t(
                "The file %(name)s is %(size)s, larger than the %(max)s that %(mode)s takes. Attach a smaller file.",
                { name: file.name, size: humanSize(file.size), max: humanSize(max_file_bytes), mode: label }
            );
        }
        return false;
    }

    removeFile() {
        this.file = null;
        this.state.fileName = "";
    }

    /** The file chosen when the question was sent, as app_ask takes it: null without one, false when it was
     * removed or replaced since, while the draft was saved or the file read, which stops the send. */
    async fileAttachment(file) {
        if (!file) {
            return null;
        }
        const dataUrl = await getDataURLFromFile(file);
        return this.file === file && { name: file.name, data: dataUrl.split(",")[1] };
    }

    answerHtml(message) {
        return markup(message.answer_html);
    }

    questionLines(message) {
        return message.question.split("\n");
    }

    replyDate(message) {
        return formatDate(deserializeDateTime(message.reply_to.date));
    }

    async send() {
        if (!this.canSend) {
            return;
        }
        this.state.isSending = true;
        // The question goes as it was when sent: the composer stays editable while the draft saves.
        const question = this.state.draft;
        const file = this.file;
        const { visit, conversationName } = this.props;
        const kwargs = {
            conversation_id: this.props.conversationId || false,
            screen: this.props.screen,
            allowed_company_ids: user.context.allowed_company_ids,
        };
        if (this.modeKey) {
            kwargs.mode = this.modeKey;
        }
        try {
            if (this.props.beforeSend && !(await this.props.beforeSend())) {
                return;
            }
            const attachment = await this.fileAttachment(file);
            if (attachment === false) {
                return;
            }
            if (attachment) {
                kwargs.attachment = attachment;
            }
            const result = await this.asked(this.orm.call("ai.conversation", "app_ask", [question], kwargs), {
                question,
                visit,
                conversationName,
                isComposed: true,
            });
            if (this.state.draft === question) {
                this.state.draft = "";
            }
            if (this.file === file) {
                this.removeFile();
            }
            // The employee may have opened another conversation or a new chat while the question was sent: its
            // messages stay.
            if (result.conversation.id === this.props.conversationId) {
                this.showMessage(result.message);
            } else if (this.props.visit === visit) {
                this.state.messages = [this.latest(result.message)];
            }
            this.props.onAsked(result.conversation, visit);
        } finally {
            this.state.isSending = false;
        }
    }

    /** The result of `request`, which asks `ask.question` on the visit `ask.visit` of the conversation
     * `ask.conversationName`, empty for a new chat; `ask.isComposed` when it was sent from the composer. One failing
     * once the employee has left that visit, or while they leave it, or after the thread went is said so with its
     * text: the composer the next chat shares would send it from there, and a thread that went took it along. */
    async asked(request, ask) {
        if (ask.isComposed) {
            this.failedAsk = null;
        }
        try {
            return await request;
        } catch (error) {
            const isGone = this.scope.isDestroyed();
            const isLost = error instanceof ConnectionLostError;
            if (isGone || !this.isOnVisit(ask.visit)) {
                this.notifyNotSent(ask, { isGone, isLost });
            } else if (ask.isComposed) {
                this.failedAsk = { ...ask, isLost };
            }
            throw error;
        }
    }

    /** Whether the employee is still on the visit `visit` and not on their way to another chat. */
    isOnVisit(visit) {
        return this.props.isOnVisit ? this.props.isOnVisit(visit) : this.props.visit === visit;
    }

    /** Say that `ask` was not sent, or may not have been on a lost connection, with its question to copy: kept on
     * screen when the thread that held it in its composer is gone. */
    notifyNotSent(ask, { isGone = false, isLost = ask.isLost } = {}) {
        const params = { conversation: ask.conversationName };
        let title;
        if (ask.conversationName) {
            title = isLost
                ? _t('The question for "%(conversation)s" may not have been sent', params)
                : _t('The question for "%(conversation)s" was not sent', params);
        } else {
            title = isLost
                ? _t("The question for a new chat may not have been sent")
                : _t("The question for a new chat was not sent");
        }
        this.notification.add(ask.question, {
            title,
            type: "warning",
            sticky: isGone && Boolean(ask.isComposed),
            className: "o_ai_assistant_not_sent",
        });
    }

    onKeydownComposer(ev) {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
            ev.preventDefault();
            this.send();
        }
    }

    async retry(message) {
        if (this.isWaiting) {
            return;
        }
        this.state.isSending = true;
        const { conversationId, visit, conversationName } = this.props;
        try {
            if (this.props.beforeSend && !(await this.props.beforeSend())) {
                return;
            }
            const result = await this.asked(
                this.orm.call("ai.conversation", "app_retry", [[conversationId], message.id]),
                { question: message.question, visit, conversationName }
            );
            message.can_retry = false;
            if (this.props.conversationId === conversationId) {
                this.showMessage(result.message);
            }
            this.props.onAsked(result.conversation, visit);
        } finally {
            this.state.isSending = false;
        }
    }

    async rate(message, feedback) {
        const ratedMessage = await this.orm.call("ai.conversation", "app_feedback", [
            [this.props.conversationId],
            message.id,
            feedback,
        ]);
        Object.assign(message, ratedMessage);
    }
}
