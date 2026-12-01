/** @odoo-module **/

import {
    CallbackRecorder,
    useCallbackRecorder,
    useSetupAction,
} from "@web/webclient/actions/action_hook";
import { getDefaultConfig, View } from "@web/views/view";

import { Component, onWillUpdateProps, useSubEnv } from "@odoo/owl";

/**
 * The draft a mode's tools keep for the conversation, in its form beside the
 * thread. The form is no view of the app's action: its name, breadcrumbs and
 * state stay its own. Its unsaved changes are saved before it reloads, on a
 * new answer or another draft, and before the app leaves it.
 */
export class AiAssistantDraft extends Component {
    setup() {
        this.formCallbacks = new CallbackRecorder();
        useSetupAction({ beforeLeave: () => this.save() });
        useCallbackRecorder(this.props.savers, () => this.save());
        useSubEnv({
            config: getDefaultConfig(),
            __beforeLeave__: this.formCallbacks,
            __getGlobalState__: new CallbackRecorder(),
            __getLocalState__: new CallbackRecorder(),
            __getContext__: new CallbackRecorder(),
            __getOrderBy__: new CallbackRecorder(),
        });
        // Built once per reload: new props would make the form load its record again.
        this.viewProps = this.formProps(this.props.draft);
        onWillUpdateProps(async (nextProps) => {
            if (this.formKey(nextProps) !== this.formKey(this.props)) {
                await this.save();
                this.viewProps = this.formProps(nextProps.draft);
            }
        });
    }

    formKey({ draft, version }) {
        return `${draft.model},${draft.id},${version}`;
    }

    formProps(draft) {
        return {
            type: "form",
            resModel: draft.model,
            resId: draft.id,
            preventCreate: true,
            display: { controlPanel: { "top-right": false, "bottom-right": false } },
        };
    }

    async save() {
        await Promise.all(this.formCallbacks.callbacks.map((callback) => callback()));
    }
}
AiAssistantDraft.components = { View };
AiAssistantDraft.template = "ai_assistant.AiAssistantDraft";
AiAssistantDraft.props = {
    draft: Object,
    // Bumped on each answer of the conversation: the form loads the draft again.
    version: Number,
    // Where the app calls save() before it shows another conversation or page.
    savers: CallbackRecorder,
};
