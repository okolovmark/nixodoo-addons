import { _t } from "@web/core/l10n/translation";
import { RPCError } from "@web/core/network/rpc";
import { patch } from "@web/core/utils/patch";
import { Record } from "@web/model/relational_model/record";
import { FetchRecordError } from "@web/model/relational_model/errors";
import { FormController } from "@web/views/form/form_controller";
import { getDefaultConfig, View } from "@web/views/view";
import { CallbackRecorder, useCallbackRecorder } from "@web/search/action_hook";

import {
    Component,
    onError,
    onMounted,
    onPatched,
    onWillUnmount,
    onWillUpdateProps,
    OwlError,
    status,
    useRef,
    useSubEnv,
    xml,
} from "@odoo/owl";

// What the read of a record raises when the record is gone or the user may not read it.
const READ_REFUSALS = ["odoo.exceptions.MissingError", "odoo.exceptions.AccessError", "odoo.exceptions.UserError"];

/** The read's own failure behind `error`, the error a load of the draft's form ends with: for a record gone or
 * refused, the server's message, "" without one; null for any other error. */
function draftReadRefusal(error) {
    // Owl's own errors, a missing template or an invalid loop among them, carry no cause of their own.
    if (!(error instanceof OwlError && "cause" in error)) {
        return null;
    }
    const { cause } = error;
    // Odoo 18's model raises this on a record it reads no more.
    if (cause instanceof FetchRecordError) {
        return "";
    }
    if (!(cause instanceof RPCError && READ_REFUSALS.includes(cause.exceptionName))) {
        return null;
    }
    return cause.data?.message || "";
}

/** The draft's form. A form that fails to load tells the pane, which says so in a render of its own; an error
 * other than the read's refusal goes on to Odoo as well. */
class AiAssistantDraftForm extends Component {
    setup() {
        onMounted(() => this.props.onLoaded());
        onError((error) => {
            const formStatus = status(this);
            if (formStatus === "mounted") {
                throw error;
            }
            // A cancelled form is one a later render of the pane replaced: its failure is no news.
            if (formStatus === "new") {
                const refusal = draftReadRefusal(error);
                this.props.onLoadFailed(refusal);
                if (refusal === null) {
                    // Past the render, as the action service rethrows the errors of a mounted action: thrown here,
                    // it would drop the pane's render that says the draft could not be opened.
                    Promise.reject(error);
                }
            }
        });
    }
}
AiAssistantDraftForm.components = { View };
AiAssistantDraftForm.template = xml`<View t-props="props.viewProps"/>`;
AiAssistantDraftForm.props = { viewProps: Object, onLoaded: Function, onLoadFailed: Function };

/**
 * The draft a mode's tools keep for the conversation, in its form beside the
 * thread. The form is no view of the app's action: its name, breadcrumbs and
 * state stay its own. Every save of the form's record goes through the pane,
 * those Odoo starts on its own included (a button, a statusbar click), and
 * the pane takes no input from the start of one until it has settled and,
 * when the form then loads again, until the new form is there: what is typed
 * meanwhile would be in no save. The form on screen stays until the next one
 * is there, built once per load: new props or a new key would load its record
 * again, dropping the edits.
 *
 * When the assistant changes the draft, the pane loads it only while idle and
 * clean: no save running, no dialog open in the page, no button of the form
 * whose action still runs, and the record neither dirty nor holding a value
 * left invalid once the form has applied what is typed in it, nor a field
 * holding text it could not apply, as a date typed, taking no input
 * meanwhile. Otherwise the form stays, taking input, under a banner whose Show
 * saves it and loads the draft; a save that fails keeps both. The employee's
 * own Save or Discard loads the draft too. A button runs from its press until
 * Odoo calls afterExecuteActionButton, which it skips for a button whose
 * context fails to evaluate or whose action another one drops: that only costs
 * the banner. Another conversation's draft shows at once: the app saves the
 * form before it opens one.
 *
 * A form that fails to load is replaced by a message saying the draft could
 * not be opened, tried again only for another draft or version.
 */
export class AiAssistantDraft extends Component {
    setup() {
        this.rootRef = useRef("root");
        this.formCallbacks = new CallbackRecorder();
        this.controllers = new Set();
        this.saving = null;
        this.idleChecks = 0;
        this.focusedBeforeChecks = null;
        useCallbackRecorder(this.props.savers, () => this.save());
        useSubEnv({
            config: getDefaultConfig(),
            aiAssistantDraftSave: (write) => this.saveRecord(write),
            aiAssistantDraftControllers: this.controllers,
            __beforeLeave__: this.formCallbacks,
            __getGlobalState__: new CallbackRecorder(),
            __getLocalState__: new CallbackRecorder(),
            __getContext__: new CallbackRecorder(),
            __getOrderBy__: new CallbackRecorder(),
        });
        this.form = null;
        this.mountedForm = null;
        this.nextForm = null;
        this.loadFailure = null;
        this.showForm(this.props);
        onWillUpdateProps(async (nextProps) => {
            if (this.formKey(nextProps) === this.shownKey) {
                return;
            }
            if (nextProps.conversationId !== this.props.conversationId) {
                this.showForm(nextProps);
            } else {
                await this.showFormIfClean(nextProps);
            }
        });
        onMounted(() => this.putNextForm());
        onPatched(() => this.putNextForm());
    }

    /** A draft or version the pane keeps off screen until Show, the form's Save or Discard, or a change found idle. */
    get isDraftWaiting() {
        return this.formKey(this.props) !== this.shownKey;
    }

    /** No save runs, no dialog is open in the page, and the form on screen runs no button. */
    get isIdle() {
        if (this.saving || document.querySelector(".o_dialog .modal")) {
            return false;
        }
        return [...this.controllers].every((controller) => !controller.isAiAssistantButtonRunning);
    }

    /** The form's record holds no change, a value left invalid included (Odoo marks the record dirty for one); read
     * once the form has applied its input. */
    get isClean() {
        return [...this.controllers].every(({ model }) => !model.root.dirty);
    }

    /** Load the draft of `props` if the pane is idle and the form clean once it has applied what is typed in it and
     * the changes its model still applies, no field left holding text it could not apply. The pane takes no input
     * meanwhile and, when the form stays, gives the focus back to the field that had it before the first check:
     * checks overlap, as the app renders again while one waits. A commit that fails, as an onchange that raises,
     * leaves the record dirty: Odoo shows the failure, the banner the draft. */
    async showFormIfClean(props) {
        if (!this.isIdle) {
            return;
        }
        if (!this.idleChecks) {
            this.focusedBeforeChecks = document.activeElement;
        }
        const inputApplied = Promise.all([...this.controllers].map(({ model }) => model._askChanges()));
        this.idleChecks++;
        this.updateInert();
        try {
            await inputApplied.catch((error) => {
                // Past the render, as Odoo shows the failure of a commit: thrown here, it would drop the app's render.
                // The legacy model rejects with no Error, its failure shown by its own handler.
                if (error instanceof Error) {
                    Promise.reject(error);
                }
            });
            // Odoo 18's _askChanges applies a typed date too, which then marks the record dirty.
            if (this.isIdle && this.isClean) {
                this.showForm(props);
            }
        } finally {
            this.idleChecks--;
            this.updateInert();
            const rootEl = this.rootRef.el;
            const focusedEl = this.focusedBeforeChecks;
            if (rootEl && !rootEl.inert && rootEl.contains(focusedEl) && document.activeElement === document.body) {
                focusedEl.focus();
            }
            if (!this.idleChecks) {
                this.focusedBeforeChecks = null;
            }
        }
    }

    /** Save the form, then show the draft that waits; a save that fails or throws keeps both. */
    async showWaitingDraft() {
        if ((await this.save()) && this.isDraftWaiting) {
            this.showForm(this.props);
            this.putNextForm();
        }
    }

    /** Load the draft of `props` in the form, which drops what the form holds. A form still loading goes at once,
     * the one on screen back in its place until the next is there: rendered again with the app, it would load
     * again. The form on screen stays for good when it shows that draft already. */
    showForm(props) {
        this.shownKey = this.formKey(props);
        const isOnScreen = this.mountedForm?.key === this.shownKey;
        this.form = this.mountedForm;
        this.nextForm = isOnScreen ? this.mountedForm : this.formOf(props);
        this.isFormLoading = !isOnScreen;
        this.updateInert();
    }

    putNextForm() {
        if (this.nextForm) {
            Object.assign(this, { form: this.nextForm, nextForm: null, loadFailure: null });
            this.render();
        }
    }

    onFormLoaded(form) {
        this.mountedForm = form;
        if (form.key === this.shownKey) {
            this.isFormLoading = false;
            this.updateInert();
        }
    }

    /** Say the draft of `form` could not be opened: for a read refused, with `refusal`, the server's message or ""
     * for none; with null, for any other failure, which Odoo shows. */
    onFormLoadFailed(form, refusal) {
        if (form !== this.form) {
            return;
        }
        const deletedMessage = _t("It may have been deleted, or you may no longer have access to it.");
        Object.assign(this, {
            form: null,
            mountedForm: null,
            loadFailure: { message: refusal === null ? "" : refusal || deletedMessage },
        });
        if (form.key === this.shownKey) {
            this.isFormLoading = false;
            this.updateInert();
        }
        this.render();
    }

    /** Once the form's changes are saved or discarded, show the draft that waits, if the pane is idle. */
    onFormSettled() {
        if (this.isDraftWaiting && this.isIdle && this.isClean) {
            this.showForm(this.props);
            this.putNextForm();
        }
    }

    /** The pane takes no input while a save runs, the form's idle check runs or the next form loads. Set on the
     * element at once: a render would wait on the form it loads. The browser moves the focus out of an inert element
     * only at its next frame. */
    updateInert() {
        const rootEl = this.rootRef.el;
        if (!rootEl) {
            return;
        }
        const isInert = Boolean(this.saving) || this.idleChecks > 0 || this.isFormLoading;
        if (isInert && rootEl.contains(document.activeElement)) {
            document.activeElement.blur();
        }
        rootEl.inert = isInert;
    }

    formKey({ draft, version }) {
        return `${draft.model},${draft.id},${version}`;
    }

    formOf(props) {
        const form = {
            key: this.formKey(props),
            props: {
                type: "form",
                resModel: props.draft.model,
                resId: props.draft.id,
                preventCreate: true,
                display: { controlPanel: { "top-right": false, "bottom-right": false } },
                // Odoo 18's beforeLeave saves through the form's save, which calls this: inside the pane's save that
                // runs, the write runs in it.
                saveRecord: (record, params) => this.saveRecord(() => record.save(params)),
                onSave: () => this.onFormSettled(),
                onDiscard: () => this.onFormSettled(),
                // Odoo 18's View takes the callback recorders from its props, not from the env
                __beforeLeave__: this.formCallbacks,
            },
            onLoaded: () => this.onFormLoaded(form),
            onLoadFailed: (refusal) => this.onFormLoadFailed(form, refusal),
        };
        return form;
    }

    /** Apply the text typed in the form that its record does not hold yet, as Odoo's own pager does before it
     * saves: the form's beforeLeave reads the record's changes without asking the fields for theirs. */
    applyInput() {
        // Odoo 18 asks the fields of each form's model on that model's own bus
        return Promise.all([...this.controllers].map(({ model }) => model._askChanges()));
    }

    /** Save the form's changes; false when they could not be saved, which keeps the user on the draft. */
    save() {
        return this.runSave(() => this.leaveForm());
    }

    async leaveForm() {
        const results = await Promise.all(this.formCallbacks.callbacks.map((callback) => callback()));
        return !results.includes(false);
    }

    /** Run `write`, a save of the form's record, inside the pane's save that runs, which started it, or as a save
     * of its own. */
    saveRecord(write) {
        return this.saving ? write() : this.runSave(write);
    }

    /** Run the save `write`, the pane inert from its start; once saved, the form shows the draft that waits, if the
     * pane is idle. A save asked while one runs, as a question sent while Show saves the draft, takes that one's
     * outcome: the pane took no input since it started, and a second would write the record again and ask the user
     * again. */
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
AiAssistantDraft.components = { AiAssistantDraftForm };
AiAssistantDraft.template = "ai_assistant.AiAssistantDraft";
AiAssistantDraft.props = {
    // The open conversation, whose draft the pane shows at once when it changes.
    conversationId: Number,
    draft: Object,
    // Bumped on each answer of the conversation: the form loads the draft again.
    version: Number,
    // Where the app calls save() before it shows another conversation or page, asks a question or leaves.
    savers: CallbackRecorder,
};

/** The draft pane's form, the one form whose env holds `aiAssistantDraftSave`. On screen, the pane knows it; a
 * button saves the record through the pane, as the form's own Save does, and runs until its action has ended. */
patch(FormController.prototype, {
    setup() {
        super.setup(...arguments);
        const controllers = this.env.aiAssistantDraftControllers;
        if (controllers) {
            onMounted(() => controllers.add(this));
            onWillUnmount(() => controllers.delete(this));
        }
    },

    beforeExecuteActionButton(clickParams) {
        const saveDraft = this.env.aiAssistantDraftSave;
        // "save" saves through the pane's saveRecord and "cancel" saves nothing; neither runs an action of its own.
        if (!saveDraft || ["save", "cancel"].includes(clickParams.special)) {
            return super.beforeExecuteActionButton(clickParams);
        }
        const executeButton = (...superArgs) => super.beforeExecuteActionButton(...superArgs);
        this.isAiAssistantButtonRunning = true;
        const saving = saveDraft(() => executeButton(clickParams));
        // Odoo runs no action, nor afterExecuteActionButton, past a save that fails or throws.
        return Promise.resolve(saving).then(
            (isSaved) => {
                this.isAiAssistantButtonRunning = isSaved !== false;
                return isSaved;
            },
            (error) => {
                this.isAiAssistantButtonRunning = false;
                throw error;
            }
        );
    },

    afterExecuteActionButton(clickParams) {
        if (this.env.aiAssistantDraftSave) {
            this.isAiAssistantButtonRunning = false;
            // Odoo calls onDiscard before a cancel button reloads the record, while it still holds the changes: the
            // pane looks again once they are gone.
            if (clickParams.special === "cancel" && this.props.onDiscard) {
                this.props.onDiscard(this.model.root);
            }
        }
        return super.afterExecuteActionButton(clickParams);
    },
});

/** The record of the draft pane's form saves through the pane, whoever asks: a statusbar click or a widget that
 * saves at once would otherwise save it beside the pane's saves. */
patch(Record.prototype, {
    save(...args) {
        const saveDraft = this.model.root === this && this.model.env.aiAssistantDraftSave;
        if (!saveDraft) {
            return super.save(...args);
        }
        const saveRecord = (...superArgs) => super.save(...superArgs);
        return saveDraft(() => saveRecord(...args));
    },
});
