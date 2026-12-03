import { Component, onError, onPatched, onWillUpdateProps, signal, t, useProps } from "@odoo/owl";
import { patch } from "@web/core/utils/patch";
import { useSubEnv } from "@web/owl2/utils";
import { CallbackRecorder, useCallbackRecorder, useSetupAction } from "@web/search/action_hook";
import { FormController } from "@web/views/form/form_controller";
import { FormErrorDialog } from "@web/views/form/form_error_dialog/form_error_dialog";
import { getDefaultConfig, View } from "@web/views/view";

/**
 * The draft a mode's tools keep for the conversation, in its form beside the
 * thread. The form is no view of the app's action: its name, breadcrumbs and
 * state stay its own. Its unsaved changes are saved before it reloads, on a
 * new answer or another draft, and before the app leaves it; a save that
 * fails, on an invalid field or "Stay here", keeps the form and its edits
 * until they are saved or discarded, and the form then shows the draft that
 * arrived meanwhile. The pane takes no input from the start of any of its
 * saves, the form's own Save and the save before one of its buttons runs
 * included, until that save has settled and, when the form then loads again,
 * until the new form is there: what is typed meanwhile would be in no save,
 * and dropped with the form. A form that fails to load leaves the old one on
 * screen, taking input.
 */
export class AiAssistantDraft extends Component {
    static template = "ai_assistant.AiAssistantDraft";
    static components = { View };

    props = useProps({
        draft: t.object(),
        // Bumped on each answer of the conversation: the form loads the draft again.
        version: t.number(),
        // Where the app calls save() before it shows another conversation or page, or asks a question.
        savers: t.instanceOf(CallbackRecorder),
    });
    rootRef = signal.ref();

    setup() {
        this.formCallbacks = new CallbackRecorder();
        this.saving = null;
        this.isFormLoading = false;
        useSetupAction({ beforeLeave: (options) => this.save(options) });
        useCallbackRecorder(this.props.savers, () => this.save());
        useSubEnv({ config: getDefaultConfig(), aiAssistantDraftSave: (write) => this.runSave(write) });
        // Set once per reload, and the key moved only after a save: new props or a new key would make the form
        // load its record again, dropping the edits.
        this.form = signal(this.formOf(this.props));
        // The draft a failed save kept from loading: a render that brings it again, before or after the failed one
        // reached the screen, asks the user no second save.
        this.keptKey = null;
        onWillUpdateProps(async (nextProps) => {
            const key = this.formKey(nextProps);
            if (key !== this.form().key && key !== this.keptKey) {
                await this.reload(nextProps);
            }
        });
        // A patch puts the form of the latest render on screen, the reloaded one included; a form that fails to
        // load never comes to one, and its error goes on up.
        onPatched(() => this.endFormLoad());
        onError((error) => {
            this.endFormLoad();
            throw error;
        });
    }

    /** Save the form's changes, then load the draft of `props`; a save that fails or throws keeps the form. */
    async reload(props) {
        if (await this.save()) {
            this.showForm(props);
        } else {
            this.keptKey = this.formKey(props);
        }
    }

    /** Once the form's changes are saved or discarded, show the draft or answer that arrived while an earlier save
     * failed. The form calls it after each of its saves, those the app asks for included. */
    onFormSettled() {
        if (this.formKey(this.props) !== this.form().key) {
            this.showForm(this.props);
        }
    }

    /** Load the draft of `props` in the form, which drops what the form holds. */
    showForm(props) {
        this.keptKey = null;
        this.form.set(this.formOf(props));
        this.isFormLoading = true;
        this.updateInert();
    }

    endFormLoad() {
        this.isFormLoading = false;
        this.updateInert();
    }

    /** The pane takes no input while a save runs or the next form loads. Set on the element at once: a render
     * would wait on the form it loads. The browser moves the focus out of an inert element only at its next
     * frame. */
    updateInert() {
        const rootEl = this.rootRef();
        if (!rootEl) {
            return;
        }
        const isInert = Boolean(this.saving) || this.isFormLoading;
        if (isInert && rootEl.contains(document.activeElement)) {
            document.activeElement.blur();
        }
        rootEl.inert = isInert;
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
                saveRecord: (record, params) => this.saveRecord(record, params),
                onSave: () => this.onFormSettled(),
                onDiscard: () => this.onFormSettled(),
                __beforeLeave__: this.formCallbacks,
            },
        };
    }

    /** Save the form's changes; false when they could not be saved, which keeps the user on the draft. A leave's
     * `options` reach the form as the action service passes them: with `forceLeave` it leaves without saving, and
     * waits for no save, as a redirect from the error dialog of the save that runs would wait for itself. */
    save(options) {
        if (options?.forceLeave) {
            return this.leaveForm(options);
        }
        return this.runSave(() => this.leaveForm());
    }

    /** The form's own Save, the pane inert as for the others. A leave's save reaches it through the form's
     * beforeLeave, inside the save that runs. */
    saveRecord(record, params) {
        const write = () => record.save(params);
        return this.saving ? write() : this.runSave(write);
    }

    async leaveForm(options) {
        const results = await Promise.all(this.formCallbacks.callbacks.map((callback) => callback(options)));
        return !results.includes(false);
    }

    /** Run the save `write`, the pane inert from its start; once saved, the form shows the draft or answer a
     * failed save kept from loading. A save asked while one runs, as a question sent while the draft saves for a
     * reload, takes that one's outcome: the pane took no input since it started, and a second would write the
     * record again and ask the user again. */
    runSave(write) {
        if (!this.saving) {
            this.saving = this.settleSave(write);
            this.updateInert();
        }
        return this.saving;
    }

    async settleSave(write) {
        let isSaved = false;
        try {
            isSaved = await write();
        } finally {
            this.saving = null;
            if (isSaved) {
                this.onFormSettled();
            }
            this.updateInert();
        }
        return isSaved;
    }
}

/**
 * The draft pane's form, the one form whose env holds `aiAssistantDraftSave`. A button saves the record through the
 * pane, as the form's own Save does. Its save-error dialog, closed without a choice, is "Stay here", as on Odoo 16:
 * Odoo adds it with no onClose, which would leave the save, the pane's input and the record waiting for good.
 */
patch(FormController.prototype, {
    setup() {
        super.setup();
        if (this.env.aiAssistantDraftSave) {
            const { dialog } = this.model;
            this.model.dialog = Object.assign(Object.create(dialog), {
                add: (Dialog, props, options) =>
                    dialog.add(
                        Dialog,
                        props,
                        Dialog === FormErrorDialog ? { onClose: props.onStayHere, ...options } : options
                    ),
            });
        }
    },

    beforeExecuteActionButton(clickParams) {
        const runDraftSave = this.env.aiAssistantDraftSave;
        // "save" goes through the pane's saveRecord already; "cancel" saves nothing.
        if (!runDraftSave || ["save", "cancel"].includes(clickParams.special)) {
            return super.beforeExecuteActionButton(clickParams);
        }
        return runDraftSave(() => super.beforeExecuteActionButton(clickParams));
    },
});
