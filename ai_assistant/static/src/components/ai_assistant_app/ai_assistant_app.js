/** @odoo-module **/

import { ConfirmationDialog } from "@web/core/confirmation_dialog/confirmation_dialog";
import { Dropdown } from "@web/core/dropdown/dropdown";
import { DropdownItem } from "@web/core/dropdown/dropdown_item";
import { deserializeDateTime, formatDateTime } from "@web/core/l10n/dates";
import { registry } from "@web/core/registry";
import { useBus, useService } from "@web/core/utils/hooks";
import { Layout } from "@web/search/layout";
import { getDefaultConfig } from "@web/views/view";
import { CallbackRecorder, useSetupAction } from "@web/webclient/actions/action_hook";

import { AiAssistantDraft } from "@ai_assistant/components/ai_assistant_draft/ai_assistant_draft";
import {
    APP_ANSWER_NOTIFICATION,
    APP_DRAFT_NOTIFICATION,
    AiAssistantThread,
} from "@ai_assistant/components/ai_assistant_thread/ai_assistant_thread";
import { useAiReportActions } from "@ai_assistant/components/ai_report_view/ai_report_actions";
import { AiReportView } from "@ai_assistant/components/ai_report_view/ai_report_view";

import { Component, onWillStart, useState, useSubEnv } from "@odoo/owl";

/**
 * The AI Assistant app: the employee's conversations, newest first, a
 * conversation with its composer, and My reports: their AI reports and those
 * shared with them, each opening on its page. On a phone the list and the
 * page take the screen in turn.
 *
 * The action's params.mode opens a mode another module adds: its own
 * conversations, its files in the composer, My reports only when it has the
 * report tools, and the draft its tools keep beside the thread, which a phone
 * shows in turn with the thread.
 */
export class AiAssistantApp extends Component {
    setup() {
        useSubEnv({ config: { ...getDefaultConfig(), ...this.env.config } });
        // Opened by its tag, from a link or a button, the action has no name: the breadcrumb
        // would read Unnamed.
        if (!this.props.action?.name) {
            this.env.config.setDisplayName(this.env._t("AI Assistant"));
        }
        this.orm = useService("orm");
        this.dialog = useService("dialog");
        this.reportActions = useAiReportActions();
        // Mounted by the quick panel, which passes props, or as a client action, which carries params.
        const params = this.props.action?.params || {};
        const reportId = this.props.reportId || params.report_id || false;
        const conversationId = this.props.conversationId || params.conversation_id || false;
        this.modeKey = params.mode || false;
        this.mode = {};
        this.draftSavers = new CallbackRecorder();
        this.state = useState({
            conversations: [],
            conversationId,
            visit: 0,
            reports: [],
            reportId,
            reportName: "",
            page: reportId ? "report" : "chat",
            isListShown: !conversationId && !reportId,
            isDraftShown: false,
            draftVersion: 0,
        });
        // How many ways off the chat on screen are under way, its draft being saved or its conversation deleted.
        this.leaveCount = 0;
        useSetupAction({ beforeLeave: () => this.saveDraft() });
        onWillStart(async () => {
            const [mode] = await Promise.all([
                this.orm.call("ai.conversation", "app_mode", [], { mode: this.modeKey }),
                this.loadConversations(),
                this.modeKey ? null : this.loadReports(),
            ]);
            this.mode = mode;
            if (this.modeKey && !this.props.action?.name) {
                this.env.config.setDisplayName(mode.label);
            }
            if (this.modeKey && mode.report_tools) {
                await this.loadReports();
            }
            // The list holds the employee's linked conversation however old: one not in it was deleted
            // since, and its thread would fail to load.
            const conversationIds = this.state.conversations.map(({ id }) => id);
            if (this.state.conversationId && !conversationIds.includes(this.state.conversationId)) {
                Object.assign(this.state, { conversationId: false, isListShown: true });
            }
        });
        useBus(this.env.services.bus_service, "notification", ({ detail: notifications }) => {
            // A refused asker may no longer read their conversations and reports: no reload to fail.
            const isAnswered = ({ type, payload }) =>
                type === APP_ANSWER_NOTIFICATION && !payload.message.is_refused;
            for (const { type, payload } of notifications) {
                if (type === APP_DRAFT_NOTIFICATION) {
                    this.showDraft(payload.conversation_id, payload.draft);
                }
            }
            const answered = notifications.filter(isAnswered);
            if (answered.length) {
                this.loadConversations();
                if (this.hasReports) {
                    this.loadReports();
                }
            }
            if (answered.some(({ payload }) => payload.conversation_id === this.state.conversationId)) {
                this.state.draftVersion++;
            }
        });
    }

    async loadConversations() {
        const kwargs = { conversation_id: this.state.conversationId };
        if (this.modeKey) {
            kwargs.mode = this.modeKey;
        }
        this.state.conversations = await this.orm.call(
            "ai.conversation",
            "app_conversations",
            [],
            kwargs
        );
    }

    async loadReports() {
        this.state.reports = await this.orm.call("ai.report", "app_reports", []);
    }

    get hasReports() {
        return !this.modeKey || this.mode.report_tools;
    }

    get currentConversation() {
        return this.state.conversations.find(({ id }) => id === this.state.conversationId);
    }

    /** The draft beside the open conversation's thread, false without one. */
    get draft() {
        return (this.state.page === "chat" && this.currentConversation?.draft) || false;
    }

    /** A draft the tools set while the employee waits: shown at once, the form loaded again. */
    showDraft(conversationId, draft) {
        const conversation = this.state.conversations.find(({ id }) => id === conversationId);
        if (conversation) {
            conversation.draft = draft;
        }
        if (conversationId === this.state.conversationId) {
            this.state.draftVersion++;
        }
    }

    /** Save the open draft's changes before the app leaves it or a question is sent; false when they could not be
     * saved: the caller stays on the draft, which is shown, on a phone in place of the thread or the list, with the
     * field to correct. */
    async saveDraft() {
        const results = await Promise.all(this.draftSavers.callbacks.map((save) => save()));
        const isSaved = !results.includes(false);
        if (!isSaved) {
            Object.assign(this.state, { isListShown: false, isDraftShown: true });
        }
        return isSaved;
    }

    get title() {
        if (this.state.page === "reports") {
            return this.env._t("My reports");
        }
        if (this.state.page === "report") {
            return this.state.reportName;
        }
        return this.currentConversation ? this.currentConversation.name : this.env._t("New chat");
    }

    lastActivity(conversation) {
        return conversation.date_last ? deserializeDateTime(conversation.date_last).toRelative() : "";
    }

    formatDate(value) {
        return formatDateTime(deserializeDateTime(value));
    }

    newChat() {
        return this.openConversation(false);
    }

    openConversation(conversationId) {
        return this.leaveChat(() => this.showChat(conversationId));
    }

    /** Save the draft, then `leave` the chat on screen for another one, or for the list on a phone. The employee is on
     * their way meanwhile: a question failing then is said so, as its text stays in the composer the next chat
     * shares. */
    async leaveChat(leave) {
        this.leaveCount++;
        try {
            if (await this.saveDraft()) {
                leave();
            }
        } finally {
            this.leaveCount--;
        }
    }

    /** Whether the employee is still on the visit `visit` of the chat and not on their way elsewhere: on a phone the
     * list of conversations, which replaces the chat, counts as elsewhere. */
    isOnVisit(visit) {
        return this.state.visit === visit && !this.leaveCount && !(this.env.isSmall && this.state.isListShown);
    }

    /** Show the conversation `conversationId`, false for a new chat, as a new visit. */
    showChat(conversationId) {
        Object.assign(this.state, {
            conversationId,
            visit: this.state.visit + 1,
            page: "chat",
            isListShown: false,
            isDraftShown: false,
        });
    }

    async openReports() {
        if (!(await this.saveDraft())) {
            return;
        }
        Object.assign(this.state, { page: "reports", isListShown: false });
    }

    async openReport(reportId) {
        if (!(await this.saveDraft())) {
            return;
        }
        const report = this.state.reports.find(({ id }) => id === reportId);
        Object.assign(this.state, {
            reportId,
            reportName: report ? report.name : "",
            page: "report",
            isListShown: false,
        });
    }

    onReportLoaded(report) {
        this.state.reportName = report.name;
    }

    onReportDeleted() {
        this.openReports();
        return this.loadReports();
    }

    async refreshReport(report) {
        await this.reportActions.refresh(report.id);
        await this.loadReports();
    }

    shareReport(report) {
        return this.reportActions.share(report.id, () => this.loadReports());
    }

    deleteReport(report) {
        this.reportActions.remove(report, () => this.onReportDeleted());
    }

    async goBack() {
        if (this.state.page === "report") {
            await this.openReports();
        } else {
            await this.leaveChat(() => (this.state.isListShown = true));
        }
    }

    /** Open the `conversation` a question went to while the employee is still on the visit it was asked on,
     * `askedVisit`: two new chats share no id. One who opened another conversation or a new chat meanwhile stays
     * there: its draft may hold changes that only the app's save before it opens a conversation keeps. */
    onAsked(conversation, askedVisit) {
        if (this.state.visit === askedVisit) {
            this.state.conversationId = conversation.id;
        }
        this.loadConversations();
    }

    async deleteConversation(conversation) {
        // Deleting the open conversation unmounts its draft, which is no part of it and keeps the edits.
        if (conversation.id === this.state.conversationId && !(await this.saveDraft())) {
            return;
        }
        this.dialog.add(ConfirmationDialog, {
            title: this.env._t("Delete conversation"),
            body: this.env._t(
                "Delete this conversation? Its questions and answers are deleted for good."
            ),
            confirmLabel: this.env._t("Delete"),
            confirm: async () => {
                const isOpen = conversation.id === this.state.conversationId;
                if (isOpen) {
                    this.leaveCount++;
                }
                try {
                    await this.orm.unlink("ai.conversation", [conversation.id]);
                    if (isOpen) {
                        Object.assign(this.state, { conversationId: false, visit: this.state.visit + 1 });
                    }
                } finally {
                    if (isOpen) {
                        this.leaveCount--;
                    }
                }
                await this.loadConversations();
            },
            cancel: () => {},
        });
    }
}
AiAssistantApp.components = {
    AiAssistantDraft,
    AiAssistantThread,
    AiReportView,
    Dropdown,
    DropdownItem,
    Layout,
};
AiAssistantApp.template = "ai_assistant.AiAssistantApp";

registry.category("actions").add("ai_assistant.app", AiAssistantApp);
