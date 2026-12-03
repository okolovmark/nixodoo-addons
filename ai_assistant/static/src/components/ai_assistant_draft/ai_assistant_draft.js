import {
    Component,
    onError,
    onMounted,
    onPatched,
    onWillUnmount,
    onWillUpdateProps,
    OwlError,
    signal,
    STATUS,
    t,
    toRaw,
    useProps,
    useScope,
    xml,
} from "@odoo/owl";
import { _t } from "@web/core/l10n/translation";
import { RPCError } from "@web/core/network/rpc";
import { patch } from "@web/core/utils/patch";
import { FetchRecordError } from "@web/model/relational_model/errors";
import { Record } from "@web/model/relational_model/record";
import { useSubEnv } from "@web/owl2/utils";
import { CallbackRecorder, useCallbackRecorder } from "@web/search/action_hook";
import { FormController } from "@web/views/form/form_controller";
import { FormErrorDialog } from "@web/views/form/form_error_dialog/form_error_dialog";
import { getDefaultConfig, View } from "@web/views/view";

// What the read of a record raises when the record is gone or the user may not read it.
const READ_REFUSALS = ["odoo.exceptions.MissingError", "odoo.exceptions.AccessError", "odoo.exceptions.UserError"];

/** What the pane says of a draft whose form failed to load because it is gone or the server refused to read it: the
 * server's message, "" without one; null for any other failure, which Odoo shows. */
function draftReadRefusal(error) {
    const cause = error instanceof OwlError ? error.cause : error;
    if (cause instanceof FetchRecordError) {
        return "";
    }
    if (cause instanceof RPCError && READ_REFUSALS.includes(cause.exceptionName)) {
        return cause.data?.message || "";
    }
    return null;
}

/** The draft's form. A form that fails to load tells the pane, and a refused read is no error of the app: the pane
 * says so in a render of its own. */
class AiAssistantDraftForm extends Component {
    static template = xml`<View t-props="this.props.viewProps"/>`;
    static components = { View };

    props = useProps({ viewProps: t.object(), onLoaded: t.function(), onLoadFailed: t.function() });

    setup() {
        const scope = useScope();
        onMounted(() => this.props.onLoaded());
        onError((error) => {
            if (scope.status === STATUS.MOUNTED) {
                throw error;
            }
            // A destroyed form is one a later render of the pane replaced: its failure is no news.
            if (scope.status === STATUS.NEW) {
                const refusal = draftReadRefusal(error);
                this.props.onLoadFailed(refusal);
                if (refusal === null) {
                    throw error;
                }
            }
        });
    }
}

/**
 * The draft a mode's tools keep for the conversation, in its form beside the
 * thread. The form is no view of the app's action: its name, breadcrumbs and
 * state stay its own. Every save of the form's record goes through the pane,
 * those Odoo starts on its own included (a button, the save as the browser
 * tab is hidden), and the pane takes no input from the start of one until it
 * has settled and, when the form then loads again, until the new form is
 * there: what is typed meanwhile would be in no save. The form on screen
 * (`form`, put there at the pane's renders of its own, and `nextForm`, the one
 * to put at the next) stays until the next one is there, built once per load:
 * new props or a new key would load its record again, dropping the edits.
 *
 * When the assistant changes the draft, the pane loads it only while idle and
 * clean: no save running, no dialog open in the page, no button of the form
 * whose action still runs, and the record neither dirty nor holding a value
 * left invalid once the form has applied what is typed in it and the model
 * has settled, taking no input meanwhile. Otherwise the form stays, taking
 * input, under a banner whose Show saves it and loads the draft; a save that
 * fails keeps both. The employee's own Save or Discard loads the draft too. A
 * button runs from its press until Odoo calls afterExecuteActionButton, which
 * it skips for a button whose context fails to evaluate or whose action
 * another one drops: that only costs the banner. Another conversation's draft
 * shows at once: the app saves the form before it opens one.
 *
 * A form that fails to load is replaced by a message saying the draft could
 * not be opened, tried again only for another draft or version.
 */
export class AiAssistantDraft extends Component {
    static template = "ai_assistant.AiAssistantDraft";
    static components = { AiAssistantDraftForm };

    props = useProps({
        // The open conversation, whose draft the pane shows at once when it changes.
        conversationId: t.number(),
        draft: t.object(),
        // Bumped on each answer of the conversation: the form loads the draft again.
        version: t.number(),
        // Where the app calls save() before it shows another conversation or page, asks a question or leaves.
        savers: t.instanceOf(CallbackRecorder),
    });
    rootRef = signal.ref();
    form = signal(null);
    shownKey = signal(null);
    loadFailure = signal(null);

    setup() {
        this.formCallbacks = new CallbackRecorder();
        this.controllers = new Set();
        this.saving = null;
        this.idleChecks = 0;
        this.focusedBeforeChecks = null;
        useCallbackRecorder(this.props.savers, (options) => this.save(options));
        useSubEnv({
            config: getDefaultConfig(),
            aiAssistantDraftSave: (write) => this.saveRecord(write),
            aiAssistantDraftControllers: this.controllers,
        });
        this.mountedForm = null;
        this.nextForm = null;
        this.showForm(this.props);
        onWillUpdateProps(async (nextProps) => {
            if (this.formKey(nextProps) === this.shownKey()) {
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
        return this.formKey(this.props) !== this.shownKey();
    }

    /** No save runs, no dialog is open in the page, and the form on screen runs no button. */
    get isIdle() {
        if (this.saving || document.querySelector(".o-overlay-container .o_dialog")) {
            return false;
        }
        return [...this.controllers].every((controller) => !controller.isAiAssistantButtonRunning);
    }

    /** The form's record holds no change, a value left invalid included (Odoo marks the record dirty for one); read
     * once its model has applied its input. Not isValid: it also fails for a required field left empty as loaded. */
    get isClean() {
        return [...this.controllers].every(({ model }) => !model.root.dirty);
    }

    /** Load the draft of `props` if the pane is idle and the form clean once it has applied what is typed in it and
     * its model has settled, as Odoo's own isDirty() waits. The pane takes no input meanwhile and, when the form
     * stays, gives the focus back to the field that had it before the first check: checks overlap, as the app renders
     * again while one waits. A commit that fails, as an onchange that raises, leaves the record dirty: the banner
     * shows. */
    async showFormIfClean(props) {
        if (!this.isIdle) {
            return;
        }
        if (!this.idleChecks) {
            this.focusedBeforeChecks = document.activeElement;
        }
        const inputApplied = Promise.all([...this.controllers].map(({ model }) => model.root.isDirty()));
        this.idleChecks++;
        this.updateInert();
        try {
            await inputApplied.catch((error) => {
                // Past the render, as Odoo shows a commit's failure from its unhandled rejection: thrown here, it
                // would drop the app's render.
                Promise.reject(error);
            });
            if (this.isIdle && this.isClean) {
                this.showForm(props);
            }
        } finally {
            this.idleChecks--;
            this.updateInert();
            const rootEl = this.rootRef();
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
        const key = this.formKey(props);
        const isOnScreen = this.mountedForm?.key === key;
        this.shownKey.set(key);
        this.form.set(this.mountedForm);
        this.nextForm = isOnScreen ? this.mountedForm : this.formOf(props);
        this.isFormLoading = !isOnScreen;
        this.updateInert();
    }

    putNextForm() {
        if (this.nextForm) {
            this.form.set(this.nextForm);
            this.loadFailure.set(null);
            this.nextForm = null;
        }
    }

    onFormLoaded(form) {
        this.mountedForm = form;
        if (form.key === this.shownKey()) {
            this.isFormLoading = false;
            this.updateInert();
        }
    }

    /** Say the draft of `form` could not be opened: for a read refused, with `refusal`, the server's message or ""
     * for none; with null, for any other failure, which Odoo shows. */
    onFormLoadFailed(form, refusal) {
        if (form.key !== this.form()?.key) {
            return;
        }
        const deletedMessage = _t("It may have been deleted, or you may no longer have access to it.");
        this.mountedForm = null;
        this.form.set(null);
        this.loadFailure.set({ message: refusal === null ? "" : refusal || deletedMessage });
        if (form.key === this.shownKey()) {
            this.isFormLoading = false;
            this.updateInert();
        }
    }

    /** Once the form's changes are saved or discarded, show the draft that waits, if the pane is idle. The form calls
     * it after each of its saves, those the app asks for included. */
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
        const rootEl = this.rootRef();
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
                noBreadcrumbs: true,
                display: { controlPanel: {} },
                saveRecord: (record, params) => this.saveRecord(() => record.save(params)),
                onSave: () => this.onFormSettled(),
                onDiscard: () => this.onFormSettled(),
                __beforeLeave__: this.formCallbacks,
            },
            onLoaded: () => this.onFormLoaded(form),
            onLoadFailed: (refusal) => this.onFormLoadFailed(form, refusal),
        };
        return form;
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

    async leaveForm(options) {
        const results = await Promise.all(this.formCallbacks.callbacks.map((callback) => callback(options)));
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
            this.saving = this.settleSave(write);
            this.updateInert();
        }
        return this.saving;
    }

    async settleSave(write) {
        let isSaved = false;
        try {
            // Started once `saving` holds this save: the record's save that `write` asks for runs inside it.
            await Promise.resolve();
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
 * The draft pane's form, the one form whose env holds `aiAssistantDraftSave`. On screen, the pane knows it. A button
 * saves the record through the pane, as the form's own Save does, and runs until its action has ended. Its save-error
 * dialog, closed without a choice, is "Stay here", as on Odoo 16: Odoo adds it with no onClose, which would leave the
 * save, the pane's input and the record waiting for good.
 */
patch(FormController.prototype, {
    setup() {
        super.setup();
        const controllers = this.env.aiAssistantDraftControllers;
        if (controllers) {
            const { dialog } = this.model;
            this.model.dialog = Object.assign(Object.create(dialog), {
                add: (Dialog, props, options) =>
                    dialog.add(
                        Dialog,
                        props,
                        Dialog === FormErrorDialog ? { onClose: props.onStayHere, ...options } : options
                    ),
            });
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
        this.isAiAssistantButtonRunning = true;
        const saving = saveDraft(() => super.beforeExecuteActionButton(clickParams));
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

/** The record of the draft pane's form saves through the pane, whoever asks: the save as the browser tab is hidden
 * would otherwise run beside the pane's saves. */
patch(Record.prototype, {
    save(options) {
        const saveDraft = toRaw(this.model.root) === toRaw(this) && this.model.env.aiAssistantDraftSave;
        if (!saveDraft) {
            return super.save(options);
        }
        return saveDraft(() => super.save(options));
    },
});
