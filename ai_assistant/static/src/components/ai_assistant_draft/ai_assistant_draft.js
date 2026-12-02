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
 * new answer or another draft, and before the app leaves it; a save that
 * fails, on an invalid field or "Stay here", keeps the form and its edits
 * until the user saves or discards them.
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
        // Built once per reload, and the key moved only after a save: new props or a new key would make the
        // form load its record again, dropping the edits.
        this.showForm(this.props);
        onWillUpdateProps(async (nextProps) => {
            if (this.formKey(nextProps) !== this.viewKey && (await this.save())) {
                this.showForm(nextProps);
            }
        });
    }

    /** Load the draft of `props` in the form, which drops what the form holds. */
    showForm(props) {
        this.viewProps = this.formProps(props.draft);
        this.viewKey = this.formKey(props);
    }

    /** Once the user saved or discarded the form's changes, show the draft or answer that arrived while an earlier
     * save failed. */
    onFormSettled() {
        if (this.formKey(this.props) !== this.viewKey) {
            this.showForm(this.props);
            this.render();
        }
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
            onSave: () => this.onFormSettled(),
            onDiscard: () => this.onFormSettled(),
        };
    }

    /** Save the form's changes; false when they could not be saved, which keeps the user on the draft. */
    async save() {
        const results = await Promise.all(this.formCallbacks.callbacks.map((callback) => callback()));
        return !results.includes(false);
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
