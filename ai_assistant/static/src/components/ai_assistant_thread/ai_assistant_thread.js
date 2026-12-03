/** @odoo-module **/

import { deserializeDateTime, formatDate } from "@web/core/l10n/dates";
import { ConnectionLostError } from "@web/core/network/rpc_service";
import { useBus, useService } from "@web/core/utils/hooks";
import { sprintf } from "@web/core/utils/strings";
import { getDataURLFromFile } from "@web/core/utils/urls";

import {
    Component,
    markup,
    onWillDestroy,
    onWillStart,
    onWillUpdateProps,
    status,
    useEffect,
    useRef,
    useState,
} from "@odoo/owl";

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
    setup() {
        this.orm = useService("orm");
        this.user = useService("user");
        this.notification = useService("notification");
        this.state = useState({ messages: [], draft: "", fileName: "", isSending: false, isLoadFailed: false });
        this.messagesRef = useRef("messages");
        this.composerRef = useRef("composer");
        this.fileInputRef = useRef("fileInput");
        // An id per instance, unique in the document, as core's CheckBox makes its own.
        this.tryLabelId = `o_ai_assistant_try_${AiAssistantThread.nextId++}`;
        // The chosen File stays out of the reactive state: FileReader reads no proxy.
        this.file = null;
        // The answers the bus carried, by message id: one may arrive before the app_ask or app_messages
        // response that still holds its question as pending.
        this.answers = new Map();
        // The last question that failed where it was asked, kept in the composer: see onWillDestroy.
        this.failedAsk = null;

        onWillStart(() => this.load(this.props.conversationId));
        // A parent render that another one overtakes calls this again with the props it had: the
        // conversation already loading is not fetched twice.
        onWillUpdateProps((nextProps) => {
            if (nextProps.conversationId !== this.loading.conversationId) {
                return this.load(nextProps.conversationId);
            }
            return this.loading.promise;
        });
        useBus(this.env.services.bus_service, "notification", ({ detail: notifications }) => {
            for (const { type, payload } of notifications) {
                if (type === APP_ANSWER_NOTIFICATION) {
                    this.answers.set(payload.message.id, payload.message);
                    if (payload.conversation_id === this.props.conversationId) {
                        this.showMessage(payload.message);
                    }
                }
            }
        });
        useEffect(
            () => {
                if (this.messagesRef.el) {
                    this.messagesRef.el.scrollTop = this.messagesRef.el.scrollHeight;
                }
            },
            () => [this.state.messages.length, this.isWaiting]
        );
        useEffect(
            () => {
                // On a phone a focused composer opens the keyboard over the answers.
                if (!this.env.isSmall) {
                    this.composerRef.el?.focus();
                }
            },
            () => [this.props.conversationId]
        );
        // The composer goes with the thread: a failed question still in it would be lost without a word.
        onWillDestroy(() => this.notifyIfTaken(this.failedAsk));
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
                    Object.assign(this.state, {
                        messages: messages.map((message) => this.latest(message)),
                        isLoadFailed: false,
                    });
                }
            },
            (error) => {
                // The thread says so and the next render loads it again, a network failure may have passed by then.
                if (this.loading.promise === promise) {
                    this.loading = {};
                    Object.assign(this.state, { messages: [], isLoadFailed: true });
                }
                // Odoo shows it as any failed request, apart from the render: a render that fails takes the quick
                // panel down.
                Promise.reject(error);
            }
        );
        this.loading = { conversationId, promise };
        return promise;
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
        const lastMessage = this.state.messages[this.state.messages.length - 1];
        return this.state.isSending || lastMessage?.state === "pending";
    }

    get canSend() {
        return Boolean(this.state.draft.trim()) && !this.isWaiting;
    }

    get modeKey() {
        return this.props.mode?.key || false;
    }

    /** The mode when a new chat introduces it; false for the app itself and for a mode without an intro. */
    get introducedMode() {
        return this.props.mode?.intro ? this.props.mode : false;
    }

    get fileTypes() {
        return this.props.mode?.file_types || [];
    }

    get placeholder() {
        if (!this.modeKey) {
            return this.env._t("Ask the AI Assistant");
        }
        return sprintf(this.env._t("Ask %s"), this.props.mode.label);
    }

    fileSize(bytes) {
        const units = [this.env._t("bytes"), this.env._t("KB"), this.env._t("MB"), this.env._t("GB")];
        let size = bytes;
        let unit = 0;
        while (size >= 1024 && unit < units.length - 1) {
            size /= 1024;
            unit++;
        }
        return `${unit ? size.toFixed(1) : size} ${units[unit]}`;
    }

    onFileChange(ev) {
        const [file] = ev.target.files;
        ev.target.value = "";
        if (!file) {
            return;
        }
        if (file.size > this.props.mode.max_file_bytes) {
            this.notification.add(
                sprintf(
                    this.env._t(
                        "The file %(name)s is %(size)s, larger than the %(max)s that %(mode)s takes. Attach a smaller file."
                    ),
                    {
                        name: file.name,
                        size: this.fileSize(file.size),
                        max: this.fileSize(this.props.mode.max_file_bytes),
                        mode: this.props.mode.label,
                    }
                ),
                { type: "danger" }
            );
            return;
        }
        this.file = file;
        this.state.fileName = file.name;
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
        // A question sent again is no longer one that failed: if the thread goes meanwhile, asked says so, once. One
        // that stops before it is asked still is.
        const failedAsk = this.failedAsk;
        this.failedAsk = null;
        let isAsked = false;
        // The question goes as it was when sent: the composer stays editable while the draft saves.
        const question = this.state.draft;
        const file = this.file;
        const { visit, conversationName } = this.props;
        const kwargs = {
            conversation_id: this.props.conversationId || false,
            screen: this.props.screen,
            allowed_company_ids: this.user.context.allowed_company_ids,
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
            isAsked = true;
            const result = await this.asked(() => this.orm.call("ai.conversation", "app_ask", [question], kwargs), {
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
            if (!isAsked && this.isGone) {
                // Stopped before it was asked, by a draft that could not be saved or a file that could not be read,
                // after the thread went: the question was not sent, and its text went with the composer.
                this.notifyNotSent({ question, visit, conversationName, isComposed: true }, { isGone: true });
            } else if (!isAsked) {
                this.failedAsk = failedAsk;
            }
        }
    }

    /** Say that `ask`, a question that failed, was not sent if the composer of the thread that went still held it. */
    notifyIfTaken(ask) {
        if (ask && this.state.draft === ask.question) {
            this.notifyNotSent(ask, { isGone: true });
        }
    }

    get isGone() {
        return status(this) === "destroyed";
    }

    /** The result of `request()`, which asks `ask.question` on the visit `ask.visit` of the conversation
     * `ask.conversationName`, empty for a new chat; `ask.isComposed` when it was sent from the composer. One failing
     * once the employee has left that visit, or while they leave it, or after the thread went, or with its text edited
     * in the composer meanwhile, is said so with its text: the composer the next chat shares would send it from there,
     * a thread that went took it along, an edit replaced it. */
    async asked(request, ask) {
        if (this.isGone) {
            // Odoo refuses the call of a thread that went: the question goes no further than the notice.
            this.notifyNotSent(ask, { isGone: true });
            return new Promise(() => {});
        }
        try {
            return await request();
        } catch (error) {
            const isGone = this.isGone;
            const isLost = error instanceof ConnectionLostError;
            const isEdited = Boolean(ask.isComposed) && this.state.draft !== ask.question;
            if (isGone || isEdited || !this.isOnVisit(ask.visit)) {
                this.notifyNotSent(ask, { isGone, isLost });
            }
            if (ask.isComposed && !isGone) {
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
     * screen for a question from the composer that the composer no longer holds, the thread gone or the text edited. */
    notifyNotSent(ask, { isGone = false, isLost = ask.isLost } = {}) {
        let title;
        if (ask.conversationName) {
            title = sprintf(
                isLost
                    ? this.env._t('The question for "%s" may not have been sent')
                    : this.env._t('The question for "%s" was not sent'),
                ask.conversationName
            );
        } else {
            title = isLost
                ? this.env._t("The question for a new chat may not have been sent")
                : this.env._t("The question for a new chat was not sent");
        }
        this.notification.add(ask.question, {
            title,
            type: "warning",
            sticky: Boolean(ask.isComposed) && (isGone || this.state.draft !== ask.question),
            className: "o_ai_assistant_not_sent",
        });
    }

    /** Put an example question in the composer to edit or send; picking one sends nothing. */
    useExample(example) {
        this.state.draft = example;
        this.composerRef.el.focus();
    }

    onKeydownComposer(ev) {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
            ev.preventDefault();
            this.send();
        }
    }

    async retry(message) {
        this.state.isSending = true;
        const { conversationId, visit, conversationName } = this.props;
        try {
            if (this.props.beforeSend && !(await this.props.beforeSend())) {
                return;
            }
            const result = await this.asked(
                () => this.orm.call("ai.conversation", "app_retry", [[conversationId], message.id]),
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
        const ratedMessage = await this.orm.call(
            "ai.conversation",
            "app_feedback",
            [[this.props.conversationId], message.id, feedback]
        );
        Object.assign(message, ratedMessage);
    }
}
AiAssistantThread.template = "ai_assistant.AiAssistantThread";
AiAssistantThread.nextId = 1;
AiAssistantThread.props = {
    conversationId: { type: [Number, Boolean] },
    // Counted up by the parent each time the employee opens a conversation or a new chat: a question sent on an
    // earlier visit leaves this one as it is.
    visit: Number,
    // Whether the employee is still on that visit and not on their way to another chat; without it, the visit alone.
    isOnVisit: { type: Function, optional: true },
    // The open conversation's name, empty for a new chat.
    conversationName: { type: String, optional: true },
    // What the quick panel was opened on; the full page has none.
    screen: { type: Object, optional: true },
    // The app's mode, as app_mode returns it; the quick panel is the app itself.
    mode: { type: Object, optional: true },
    // Called with the conversation a question went to and the visit it was asked on.
    onAsked: Function,
    onOpenReport: Function,
    // Saves the mode's draft before a question is sent or retried, whose tools read it as stored; false keeps the
    // question unasked.
    beforeSend: { type: Function, optional: true },
};
