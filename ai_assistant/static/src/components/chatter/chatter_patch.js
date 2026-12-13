/** @odoo-module **/

import { Chatter } from "@mail/core/web/chatter";
import { onWillDestroy } from "@odoo/owl";
import { patch } from "@web/core/utils/patch";
import { session } from "@web/session";

import { AskAiDialog } from "@ai_assistant/components/ask_ai_dialog/ask_ai_dialog";

export const ANSWER_NOTIFICATION = "ai_assistant/answer";

patch(Chatter.prototype, {
    setup() {
        super.setup(...arguments);
        // The AI Assistant posted its answer on a record the asker may have open: a record's chatter
        // gets no new messages over the bus otherwise.
        const busService = this.env.services.bus_service;
        const onNotification = ({ detail: notifications }) => {
            const thread = this.state.thread;
            for (const { type, payload } of notifications) {
                if (type === ANSWER_NOTIFICATION && thread?.model === payload.model && thread.id === payload.id) {
                    this.threadService.fetchNewMessages(thread);
                }
            }
        };
        busService.addEventListener("notification", onNotification);
        onWillDestroy(() => busService.removeEventListener("notification", onNotification));
    },

    /** Ask AI is for the AI Assistant's group, on a saved record, never on the assistants' own records. */
    get hasAskAi() {
        const thread = this.state.thread;
        return Boolean(session.can_ask_ai && thread?.id && !thread.model.startsWith("ai."));
    },

    onClickAskAi() {
        const thread = this.state.thread;
        this.env.services.dialog.add(AskAiDialog, {
            resModel: thread.model,
            resId: thread.id,
            onAsked: () => this.threadService.fetchNewMessages(thread),
        });
    },
});
