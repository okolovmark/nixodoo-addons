/** @odoo-module **/

import { patch } from "@web/core/utils/patch";
import {
    CallbackRecorder,
    useCallbackRecorder,
    useSetupAction,
} from "@web/webclient/actions/action_hook";
import { FormController } from "@web/views/form/form_controller";
import { getDefaultConfig, View } from "@web/views/view";

import { Component, onError, onMounted, onPatched, onWillUpdateProps, useRef, useSubEnv } from "@odoo/owl";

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
    setup() {
        this.rootRef = useRef("root");
        this.formCallbacks = new CallbackRecorder();
        this.saving = null;
        useSetupAction({ beforeLeave: () => this.save() });
        useCallbackRecorder(this.props.savers, () => this.save());
        useSubEnv({
            config: getDefaultConfig(),
            aiAssistantDraftSave: (write) => this.runSave(write),
            __beforeLeave__: this.formCallbacks,
            __getGlobalState__: new CallbackRecorder(),
            __getLocalState__: new CallbackRecorder(),
            __getContext__: new CallbackRecorder(),
            __getOrderBy__: new CallbackRecorder(),
        });
        // The draft a failed save kept from loading: a render that brings it again, before or after the failed one
        // reached the screen, asks the user no second save.
        this.keptKey = null;
        // Built once per reload, and the key moved only after a save: new props or a new key would make the
        // form load its record again, dropping the edits.
        this.showForm(this.props);
        onWillUpdateProps(async (nextProps) => {
            const key = this.formKey(nextProps);
            if (key !== this.viewKey && key !== this.keptKey) {
                await this.reload(nextProps);
            }
        });
        // A patch puts the form of the latest render on screen, the reloaded one included; a form that fails to
        // load never comes to one, and its error goes on up.
        onMounted(() => this.endFormLoad());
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

    /** Load the draft of `props` in the form, which drops what the form holds. */
    showForm(props) {
        this.keptKey = null;
        this.viewProps = this.formProps(props.draft);
        this.viewKey = this.formKey(props);
        this.isFormLoading = true;
        this.updateInert();
    }

    endFormLoad() {
        this.isFormLoading = false;
        this.updateInert();
    }

    /** Once the form's changes are saved or discarded, show the draft or answer that arrived while an earlier save
     * failed. */
    onFormSettled() {
        if (this.formKey(this.props) !== this.viewKey) {
            this.showForm(this.props);
            this.render();
        }
    }

    /** The pane takes no input while a save runs or the next form loads. Set on the element at once: a render
     * would wait on the form it loads. The browser moves the focus out of an inert element only at its next
     * frame. */
    updateInert() {
        const rootEl = this.rootRef.el;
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

    formProps(draft) {
        return {
            type: "form",
            resModel: draft.model,
            resId: draft.id,
            preventCreate: true,
            display: { controlPanel: { "top-right": false, "bottom-right": false } },
            saveRecord: (record) => this.runSave(() => record.save()),
            onSave: () => this.onFormSettled(),
            onDiscard: () => this.onFormSettled(),
        };
    }

    /** Apply the text typed in the form that its record does not hold yet, as Odoo's own pager does before it
     * saves: the form's beforeLeave reads the record's changes without asking the fields for theirs. */
    applyInput() {
        const proms = [];
        this.env.bus.trigger("RELATIONAL_MODEL:NEED_LOCAL_CHANGES", { proms });
        return Promise.all(proms);
    }

    /** Save the form's changes; false when they could not be saved, which keeps the user on the draft. */
    save() {
        return this.runSave(() => this.leaveForm());
    }

    async leaveForm() {
        const results = await Promise.all(this.formCallbacks.callbacks.map((callback) => callback()));
        return !results.includes(false);
    }

    /** Run the save `write`, the pane inert from its start; once saved, the form shows the draft or answer a
     * failed save kept from loading. A save asked while one runs, as a question sent while the draft saves for a
     * reload, takes that one's outcome: the pane took no input since it started, and a second would write the
     * record again and ask the user again. */
    runSave(write) {
        if (!this.saving) {
            // Before the blur, whose change event would apply the typed text after the save reads the form's changes.
            const inputApplied = this.applyInput();
            this.saving = this.settleSave(inputApplied, write);
            this.updateInert();
        }
        return this.saving;
    }

    async settleSave(inputApplied, write) {
        let isSaved = false;
        try {
            await inputApplied;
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
AiAssistantDraft.components = { View };
AiAssistantDraft.template = "ai_assistant.AiAssistantDraft";
AiAssistantDraft.props = {
    draft: Object,
    // Bumped on each answer of the conversation: the form loads the draft again.
    version: Number,
    // Where the app calls save() before it shows another conversation or page, or asks a question.
    savers: CallbackRecorder,
};

/** A button of the draft pane's form, the one form whose env holds `aiAssistantDraftSave`, saves the record through
 * the pane, as the form's own Save does. */
patch(FormController.prototype, "ai_assistant.draft_form", {
    beforeExecuteActionButton(clickParams) {
        const runDraftSave = this.env.aiAssistantDraftSave;
        // "save" goes through the pane's saveRecord already; "cancel" saves nothing.
        if (!runDraftSave || ["save", "cancel"].includes(clickParams.special)) {
            return this._super(clickParams);
        }
        const executeButton = this._super;
        return runDraftSave(() => executeButton(clickParams));
    },
});
