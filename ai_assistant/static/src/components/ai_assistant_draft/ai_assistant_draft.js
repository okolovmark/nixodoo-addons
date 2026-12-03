import { Component, onWillUpdateProps, signal, t, useProps } from "@odoo/owl";
import { useSubEnv } from "@web/owl2/utils";
import { CallbackRecorder, useCallbackRecorder, useSetupAction } from "@web/search/action_hook";
import { getDefaultConfig, View } from "@web/views/view";

/**
 * The draft a mode's tools keep for the conversation, in its form beside the
 * thread. The form is no view of the app's action: its name, breadcrumbs and
 * state stay its own. Its unsaved changes are saved before it reloads, on a
 * new answer or another draft, and before the app leaves it; a save that
 * fails, on an invalid field or "Stay here", keeps the form and its edits
 * until the user saves or discards them.
 */
export class AiAssistantDraft extends Component {
    static template = "ai_assistant.AiAssistantDraft";
    static components = { View };

    props = useProps({
        draft: t.object(),
        // Bumped on each answer of the conversation: the form loads the draft again.
        version: t.number(),
        // Where the app calls save() before it shows another conversation or page.
        savers: t.instanceOf(CallbackRecorder),
    });

    setup() {
        this.formCallbacks = new CallbackRecorder();
        useSetupAction({ beforeLeave: (options) => this.save(options) });
        useCallbackRecorder(this.props.savers, () => this.save());
        useSubEnv({ config: getDefaultConfig() });
        // Set once per reload, and the key moved only after a save: new props or a new key would make the form
        // load its record again, dropping the edits.
        this.form = signal(this.formOf(this.props));
        onWillUpdateProps(async (nextProps) => {
            if (this.formKey(nextProps) !== this.form().key && (await this.save())) {
                this.form.set(this.formOf(nextProps));
            }
        });
    }

    /** Once the user saved or discarded the form's changes, show the draft or answer that arrived while an earlier
     * save failed. */
    onFormSettled() {
        if (this.formKey(this.props) !== this.form().key) {
            this.form.set(this.formOf(this.props));
        }
    }

    formKey({ draft, version }) {
        return `${draft.model},${draft.id},${version}`;
    }

    formOf(props) {
        return {
            key: this.formKey(props),
            props: {
                type: "form",
                resModel: props.draft.model,
                resId: props.draft.id,
                preventCreate: true,
                noBreadcrumbs: true,
                display: { controlPanel: {} },
                onSave: () => this.onFormSettled(),
                onDiscard: () => this.onFormSettled(),
                __beforeLeave__: this.formCallbacks,
            },
        };
    }

    /** Save the form's changes; false when they could not be saved, which keeps the user on the draft. A leave's
     * `options` reach the form as the action service passes them: with `forceLeave` it leaves without saving. */
    async save(options) {
        const results = await Promise.all(this.formCallbacks.callbacks.map((callback) => callback(options)));
        return !results.includes(false);
    }
}
