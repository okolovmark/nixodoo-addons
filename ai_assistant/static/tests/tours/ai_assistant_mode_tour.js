import { formatDate } from "@web/core/l10n/dates";
import { ConnectionLostError, RPCError } from "@web/core/network/rpc";
import { busService } from "@bus/services/bus_service";
import { registry } from "@web/core/registry";
import { patch } from "@web/core/utils/patch";
import { Record } from "@web/model/relational_model/record";
import { RelationalModel } from "@web/model/relational_model/relational_model";
import { FormController } from "@web/views/form/form_controller";
import { View } from "@web/views/view";
import { getTemplate } from "@web/core/templates";
import { _t } from "@web/core/l10n/translation";

import { App } from "@odoo/owl";

import { AiAssistantThread } from "@ai_assistant/components/ai_assistant_thread/ai_assistant_thread";

import { AiAssistantDraft } from "@ai_assistant/components/ai_assistant_draft/ai_assistant_draft";

import { Component, onWillStart } from "@odoo/owl";

let unpatch_ai_assistant_mode_tour_broken_input = null;

let unpatch_ai_assistant_mode_tour_broken_save = null;

function isShown(selector) {
    const element = document.querySelector(selector);
    return Boolean(element && element.offsetParent);
}

function checkNoSidewaysScroll() {
    if (document.documentElement.scrollWidth > window.innerWidth) {
        throw new Error("The page scrolls sideways.");
    }
}

/** On a phone, fail unless the draft is on screen alone; `when` it could not be saved. */
function checkDraftTakesTheScreen(when) {
    const shown = [".o_ai_assistant_thread", ".o_ai_assistant_sidebar"].filter(isShown);
    if (!isShown(".o_ai_assistant_draft") || shown.length) {
        throw new Error(`A draft that cannot be saved ${when} is not shown alone: ${shown.join(", ")} shown.`);
    }
}

// Kept in step with test_ai_assistant_mode_tour.py.
const DRAFT = "AI Assistant Draft Acme";
const EDITED_DRAFT = "AI Assistant Draft Edited";
const OTHER_DRAFT = "AI Assistant Draft Beta";
const HELD_DRAFT = "AI Assistant Draft Held";
const SENT_DRAFT = "AI Assistant Draft Sent";
const SENT_QUESTION = "Price the draft.";
const SAVING_DRAFT = "AI Assistant Draft Saving";
const NEXT_QUESTION = "Then ship it.";
const RETRIED_DRAFT = "AI Assistant Draft Retried";
const TAKEN_DRAFT = "AI Assistant Draft Taken";
const KEPT_DRAFT = "AI Assistant Draft Kept";
const UNREADABLE_DRAFT = "AI Assistant Draft Unreadable";
const FIXED_DRAFT = "AI Assistant Draft Fixed";
const PRESSED_DRAFT = "AI Assistant Draft Pressed";
const PRESSED_AGAIN_DRAFT = "AI Assistant Draft Pressed Again";
const STATUS_DRAFT = "AI Assistant Draft Status";
const WIZARD_DRAFT = "AI Assistant Draft Wizard";
const UNFROZEN_DRAFT = "AI Assistant Draft Unfrozen";
const CHILD_CONTACT = "AI Assistant Draft Child";
const RENAMED_CHILD = "AI Assistant Draft Child Renamed";
const BROKEN_DRAFT = "AI Assistant Draft Broken";
const FAILING_DRAFT = "AI Assistant Draft Failing";
const THIRD_DRAFT = "AI Assistant Draft Third";
const RETRY_TYPED_DRAFT = "AI Assistant Draft Typed On Retry";
const SEND_TYPED_DRAFT = "AI Assistant Draft Typed On Send";
const NEW_CHAT_TYPED_DRAFT = "AI Assistant Draft Typed On New Chat";
const REFUSED_EMAIL = "refused.draft@example.com";
const ASK_REFUSAL = "The AI Assistant is away.";
const DRAFT_BUTTON = "action_ai_assistant_tour_button";
const MISSING_TEMPLATE = "ai_assistant.mode_tour_missing_template";
// Kept in step with MODE and MODE_LINK of test_ai_assistant_modes.py.
const MODE_KEY = "test_drafting";
const INTRO = "Turn a parts file into a draft to review.";
const STEPS = ["Attach the parts file.", "Check the draft beside the chat.", "Press Confirm when it is right."];
// The first wraps on a phone.
const EXAMPLES = [
    "Draft the parts of this file and say which of them the catalogue does not hold yet",
    "The screw is M3, not M4",
];
const LINK = { label: "How test drafting works", url: "/web#model=res.partner&view_type=list" };
const NEW_TAB_HINT = "(opens in a new tab)";
const GENERAL_LINE = "Ask about your data or how Odoo works here.";

// The widget the contact form of the Owl-error test shows, whose template is missing.
class MissingTemplateField extends Component {}
MissingTemplateField.template = MISSING_TEMPLATE;
registry.category("fields").add("ai_assistant_mode_tour_missing_template", { component: MissingTemplateField });

const PANE = ".o_ai_assistant_app .o_ai_assistant_draft";
const BANNER = `${PANE} .o_ai_assistant_draft_waiting`;
const NAME_INPUT = `${PANE} .o_field_widget[name=name] .o_input`;
const EMAIL_INPUT = `${PANE} .o_field_widget[name=email] input`;
const DATE_FIELD = `${PANE} .o_field_widget[name=x_ai_tour_date]`;
const DATE_INPUT = `${DATE_FIELD} input`;
const TYPED_EMAIL = "typed.draft@example.com";
const SAVED_DATE = "2026-12-01";

/** The date the pane's form shows in the tour's date field, as typed: Odoo 19 shows a date it is not editing as a
 * button, the date in full in its tooltip. */
function shownDate() {
    const field = document.querySelector(DATE_FIELD);
    const input = field?.querySelector("input");
    return input ? input.value : field?.querySelector("button")?.dataset.tooltip;
}

/** Fail unless the pane's form holds the name `name`, and the pane has set up no form since `holdDraftLoad`. */
function checkFormKept(name) {
    const faults = [];
    const shownName = document.querySelector(NAME_INPUT)?.value;
    if (shownName !== name) {
        faults.push(`its name is "${shownName}"`);
    }
    if (document.body.classList.contains("o_ai_assistant_tour_load_held")) {
        faults.push("the pane loaded a draft");
    }
    if (faults.length) {
        throw new Error(`The form under the banner: ${faults.join(", ")}.`);
    }
}

let draftLoadHold = null;

// A form the pane sets up while `holdDraftLoad` holds waits for releaseDraftLoad(), and so does one the app's render
// sets up anew while the first loads.
patch(View.prototype, {
    setup() {
        super.setup(...arguments);
        if (this.env.aiAssistantDraftSave && draftLoadHold) {
            const { promise } = draftLoadHold;
            document.body.classList.add("o_ai_assistant_tour_load_held");
            onWillStart(() => promise);
        }
    },
});

/** Hold the forms the pane sets up from now on until releaseDraftLoad(); mark the body once one waits. */
function holdDraftLoad() {
    document.body.classList.remove("o_ai_assistant_tour_load_held");
    let resolve = null;
    const promise = new Promise((resolvePromise) => (resolve = resolvePromise));
    draftLoadHold = { promise, resolve };
}

function releaseDraftLoad() {
    const { resolve } = draftLoadHold;
    draftLoadHold = null;
    resolve();
}

// The draft pane set up last, whose state a tour reads.
let draftPane = null;

patch(AiAssistantDraft.prototype, {
    setup() {
        super.setup(...arguments);
        draftPane = this;
    },
});

/** Fail if the pane shows the banner of a draft that waits. */
function checkNoBanner() {
    if (document.querySelector(BANNER)) {
        throw new Error("The pane shows the banner of a draft it has loaded.");
    }
}

/** Keep from the console the next `count` errors whose arguments `isExpected`, which a tour fails on, and mark the
 * body `marker` once the last has come. */
export function catchConsoleError(isExpected, marker, count = 1) {
    const consoleError = console.error;
    let left = count;
    console.error = (...args) => {
        if (isExpected(args)) {
            if (--left === 0) {
                console.error = consoleError;
                document.body.classList.add(marker);
            }
            return;
        }
        consoleError(...args);
    };
}

// Odoo 18's bus service hands a notification to the callbacks subscribed to its type alone, out of a tour's reach: the
// tours record them, as this file loads, before the web client starts its services, to hand one over client side.
const busCallbacks = {};
patch(busService, {
    start() {
        const service = super.start(...arguments);
        const { subscribe, unsubscribe } = service;
        service.subscribe = (type, callback) => {
            (busCallbacks[type] ||= new Set()).add(callback);
            return subscribe(type, callback);
        };
        service.unsubscribe = (type, callback) => {
            busCallbacks[type]?.delete(callback);
            return unsubscribe(type, callback);
        };
        return service;
    },
});

/** Hand the notification `type` with `payload` to the callbacks subscribed to it, as the bus service does. */
export function deliverBusNotification(type, payload) {
    const callbacks = [...(busCallbacks[type] || [])];
    if (!callbacks.length) {
        throw new Error(`Nothing listens to the bus notification ${type}.`);
    }
    for (const callback of callbacks) {
        callback(payload, { id: 0 });
    }
}

const xhrSend = XMLHttpRequest.prototype.send;
let releaseDraftSave = null;
let releaseButtonMethod = null;
let releaseOnchange = null;
let releaseAsk = null;
let releaseMessages = null;
let releaseUnlink = null;
let releaseFileRead = null;
const draftWrites = [];
let isAskedWhileSaving = false;

/** Tell the app, as a tool would, that the conversation's draft is the contact `name`; mark the body `marker`.
 * Read by search alone: a contact that cannot be read can be the draft. */
async function setDraft(name, marker) {
    const { orm } = odoo.__WOWL_DEBUG__.root.env.services;
    const [draftId] = await orm.search("res.partner", [["name", "=", name]]);
    return setDraftId(draftId, name, marker);
}

/** Tell the app that the conversation's draft is the contact `draftId`, which may be gone; mark the body
 * `marker`. */
async function setDraftId(draftId, name, marker) {
    const { orm } = odoo.__WOWL_DEBUG__.root.env.services;
    const [conversation] = await orm.searchRead("ai.conversation", [["assistant_mode", "=", MODE_KEY]], ["id"]);
    deliverBusNotification("ai_assistant/app_draft", {
        conversation_id: conversation.id,
        draft: { model: "res.partner", id: draftId, name },
    });
    document.body.classList.add(marker);
}

/** Mark the body `marker` once the next request whose body holds each of `parts` is answered. */
export function markAnswered(parts, marker) {
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
        if (typeof body === "string" && parts.every((part) => body.includes(part))) {
            XMLHttpRequest.prototype.send = send;
            this.addEventListener("loadend", () => document.body.classList.add(marker));
        }
        return send.call(this, body);
    };
}

/** Tell the app an answer of another conversation came, which reads its lists again: the open conversation's draft
 * comes back the same, in a new object. */
function answerAnotherConversation() {
    deliverBusNotification("ai_assistant/app_answer", {
        conversation_id: 0,
        exchange_id: 0,
        message: { id: 0, is_refused: false },
    });
}

/** Hold the next call of the method `method` until the returned function is called, with true to have it fail as a
 * lost connection does instead; mark the body o_ai_assistant_tour_<name>_held once it waits, and
 * o_ai_assistant_tour_<name>_answered once it is answered. */
export function holdMethodCall(method, name) {
    const send = XMLHttpRequest.prototype.send;
    let release = null;
    const released = new Promise((resolve) => (release = resolve));
    XMLHttpRequest.prototype.send = function (body) {
        if (typeof body === "string" && body.includes(`"method":"${method}"`)) {
            XMLHttpRequest.prototype.send = send;
            document.body.classList.add(`o_ai_assistant_tour_${name}_held`);
            this.addEventListener("loadend", () => document.body.classList.add(`o_ai_assistant_tour_${name}_answered`));
            released.then((isLost) => (isLost ? this.dispatchEvent(new ProgressEvent("error")) : send.call(this, body)));
            return;
        }
        return send.call(this, body);
    };
    return release;
}

/** Hold the call of the draft form's button until releaseButtonMethod(). */
function holdButtonMethod() {
    releaseButtonMethod = holdMethodCall(DRAFT_BUTTON, "button");
}

/** Make the next save of a form throw, as one whose request fails outside the form's own save dialog. */
function breakNextDraftSave() {
    unpatch_ai_assistant_mode_tour_broken_save = patch(FormController.prototype, {
        async beforeLeave() {
            unpatch_ai_assistant_mode_tour_broken_save();
            const error = new RPCError("The save broke.");
            error.exceptionName = "odoo.exceptions.UserError";
            error.data = { name: error.exceptionName, message: "The save broke.", arguments: ["The save broke."] };
            throw error;
        },
    });
}

/** Make the next record's apply of what is typed in its form fail with an Error, as a field's broken code would. */
function breakNextInputApply() {
    unpatch_ai_assistant_mode_tour_broken_input = patch(RelationalModel.prototype, {
        _askChanges() {
            unpatch_ai_assistant_mode_tour_broken_input();
            return Promise.reject(new Error("The input broke."));
        },
    });
}

/** Fail unless the app shows the conversation `name`, its draft named `draftName`, and not the question `asked`
 * that was sent from another. */
function checkStayedOn(name, draftName, asked) {
    const faults = [];
    const title = document.querySelector(".o_ai_assistant_app .o_ai_assistant_title").textContent.trim();
    if (title !== name) {
        faults.push(`it shows "${title}"`);
    }
    const shownDraftName = document.querySelector(NAME_INPUT)?.value;
    if (shownDraftName !== draftName) {
        faults.push(`its draft is named "${shownDraftName}"`);
    }
    const questions = [...document.querySelectorAll(".o_ai_assistant_app .o_ai_assistant_question")];
    if (questions.some((question) => question.textContent.trim() === asked)) {
        faults.push(`its thread shows "${asked}"`);
    }
    if (faults.length) {
        throw new Error(`The conversation opened while a question was asked: ${faults.join(", ")}.`);
    }
}

let draftLeaves = 0;

/** Count in draftLeaves the leaves of a form from now on, each save the app or the pane asks of the draft's. */
function countDraftLeaves() {
    patch(FormController.prototype, {
        beforeLeave() {
            draftLeaves++;
            return super.beforeLeave(...arguments);
        },
    });
}

/** Whether the error the console gets is a rejection by a lost connection, as the error service logs it. */
export function isConnectionLostRejected() {
    const reason = window.event?.reason;
    return reason instanceof ConnectionLostError || reason?.cause instanceof ConnectionLostError;
}

/** Make the next read of a contact fail as a lost connection does. */
function loseConnectionOnNextDraftLoad() {
    // Odoo 18's orm keeps the rpc it started with: the request itself fails, as on a lost connection.
    const release = holdMethodCall("web_read", "lost_load");
    release(true);
}

/** Fail unless the pane shows no form and says, with no more, that the draft could not be opened. */
function checkDraftNotOpenedNeutrally() {
    if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_draft .o_form_view")) {
        throw new Error("A draft that could not be opened: the pane shows a form.");
    }
    const text = document.querySelector(".o_ai_assistant_app .o_ai_assistant_draft_error").textContent.trim();
    if (text !== "This draft could not be opened.") {
        throw new Error(`The pane says of a draft it could not open: ${text}`);
    }
}

/** Hold the writes of a contact sent from now on until releaseDraftSave(), keeping their requests in draftWrites,
 * and note in isAskedWhileSaving a question asked while one waits; mark the body `marker` once one waits. Held at
 * the request, whichever way the open form's model sends it. */
function holdDraftSave(marker = "o_ai_assistant_tour_save_held") {
    const send = xhrSend;
    let isReleased = false;
    const released = new Promise((resolve) => {
        releaseDraftSave = () => {
            isReleased = true;
            resolve();
        };
    });
    XMLHttpRequest.prototype.send = function (body) {
        const request = typeof body === "string" ? body : "";
        if (request.includes('"model":"res.partner"') && request.includes('"method":"web_save"')) {
            draftWrites.push(request);
            document.body.classList.add(marker);
            released.then(() => send.call(this, body));
            return;
        }
        if (request.includes('"method":"app_ask"') && !isReleased) {
            isAskedWhileSaving = true;
        }
        return send.call(this, body);
    };
}

/** Fail unless the pane shows no form, and no dialog is open. */
function checkDraftNotOpened() {
    const faults = [];
    if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_draft .o_form_view")) {
        faults.push("the pane shows a form");
    }
    if (document.querySelector(".modal")) {
        faults.push("a dialog is open");
    }
    if (faults.length) {
        throw new Error(`A draft that could not be opened: ${faults.join(", ")}.`);
    }
}

/** Attach the file `name` to the question in the composer. */
function attachFile(name) {
    const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_file_input");
    const transfer = new DataTransfer();
    transfer.items.add(new File(["part,quantity\n"], name, { type: "text/csv" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change"));
}

/** Hold the next read of a file until the returned function is called, with true to have it fail instead; mark the
 * body o_ai_assistant_tour_read_held once it waits, and o_ai_assistant_tour_read_done once it is read. */
function holdFileRead() {
    const read = FileReader.prototype.readAsDataURL;
    let release = null;
    const released = new Promise((resolve) => (release = resolve));
    FileReader.prototype.readAsDataURL = function (blob) {
        FileReader.prototype.readAsDataURL = read;
        document.body.classList.add("o_ai_assistant_tour_read_held");
        this.addEventListener("loadend", () => document.body.classList.add("o_ai_assistant_tour_read_done"));
        released.then((isFailed) => (isFailed ? this.dispatchEvent(new ProgressEvent("error")) : read.call(this, blob)));
    };
    return release;
}

/** Type `text` in the composer, then mark the body once the button `send` takes it: Odoo 16's tour service ignores
 * `disabled=""` going away (old and new value both read ""), so a step waiting for the button to be enabled waits for
 * the mark instead. */
export function typeQuestion(text, send = ".o_ai_assistant_app .o_ai_assistant_send") {
    return async (actions) => {
        document.body.classList.remove("o_ai_assistant_tour_send_ready");
        await actions.edit(text);
        const mark = () => {
            const button = document.querySelector(send);
            if (button && !button.disabled) {
                document.body.classList.add("o_ai_assistant_tour_send_ready");
            } else {
                setTimeout(mark, 50);
            }
        };
        mark();
    };
}

const openedInTheMode = [
    {
        content: "The app opens in the mode, under its label",
        // A phone shows Odoo 18's breadcrumbs in the navbar.
        trigger:
            '.o_ai_assistant_app > .o_control_panel .o_last_breadcrumb_item:contains("Test drafting"), ' +
            '.o_navbar_breadcrumbs .o_last_breadcrumb_item:contains("Test drafting")',
    },
    {
        content: "The conversation of the mode is open",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("Draft it.")',
    },
    {
        content: "The conversation shows its messages, not the mode's intro",
        // Its answer may be one the AI Assistant could not give (the Retry tour): the question is the message to wait for.
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("Draft it.")',
        run: () => {
            if (document.querySelector(".o_ai_assistant_app :is(.o_ai_assistant_intro, .o_ai_assistant_example)")) {
                throw new Error("A conversation with messages shows the mode's intro or examples.");
            }
        },
    },
    {
        content: "The composer takes a file, and the mode has no My reports",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_reports")) {
                throw new Error("A mode without the report tools lists My reports.");
            }
        },
    },
    {
        content: "The composer names the mode",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question_input[placeholder="Ask Test drafting"]',
    },
];

registry.category("web_tour.tours").add("ai_assistant_mode_draft_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "The draft's form shows beside the thread",
        trigger: ".o_ai_assistant_app .o_ai_assistant_thread .o_ai_assistant_answer_body",
    },
    {
        content: "The draft's form shows beside the thread",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_view .o_field_widget[name=name] .o_input",
        run: () => {
            if (isShown(".o_ai_assistant_draft_toggle")) {
                throw new Error("A desktop shows the chat or draft toggle.");
            }
            const chatter = document.querySelector(".o_ai_assistant_draft .o-mail-Form-chatter");
            if (!chatter || chatter.offsetParent) {
                throw new Error("The draft's form shows its chatter in the pane.");
            }
            checkNoSidewaysScroll();
        },
    },
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: "clear",
    },
    {
        content: "A tool sets another draft while the form cannot be saved",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form, its name emptied, under the banner, and takes input",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form, its name emptied, under the banner, and takes input",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting:contains("The assistant may have changed this draft.")`,
        run: () => checkFormKept(""),
    },
    {
        content: "Start a new chat, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "The app stays on the draft, which takes input, its name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget.o_field_invalid[name=name] .o_input",
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_empty")) {
                throw new Error("A draft that could not be saved was left for a new chat.");
            }
        },
    },
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${EDITED_DRAFT}`,
    },
    {
        content: "Save the draft, the save held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While it saves, the pane takes no input",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftSave(),
    },
    {
        content: "Once saved, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
    {
        content: "Empty the name of that draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: "clear",
    },
    {
        content: "A tool sets the first draft again while the form cannot be saved",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: () => {
            holdDraftLoad();
            return setDraft(EDITED_DRAFT, "o_ai_assistant_tour_first_draft_set");
        },
    },
    {
        content: "The form keeps its changes and takes input, under the banner",
        trigger: "body.o_ai_assistant_tour_first_draft_set",
    },
    {
        content: "The form keeps its changes and takes input, under the banner",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => checkFormKept(""),
    },
    {
        content: "Discard the changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: "click",
    },
    {
        content: "Once discarded, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it as stored, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${EDITED_DRAFT}")`,
        run: () => checkNoBanner(),
    },
    {
        content: "A tool sets the other draft again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: () => setDraft(OTHER_DRAFT, "o_ai_assistant_tour_other_draft_set"),
    },
    {
        content: "The pane shows the other draft, its emptied name discarded",
        trigger: "body.o_ai_assistant_tour_other_draft_set",
    },
    {
        content: "The pane shows the other draft, its emptied name discarded",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
    },
    {
        content: "Edit that draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${OTHER_DRAFT} Edited`,
    },
    {
        content: "Start a new chat, which saves the draft first",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "A new chat has no draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_empty",
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_draft")) {
                throw new Error("A new chat shows the draft of another conversation.");
            }
        },
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_send_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Type in the draft's name, the field focused, and a tool sets the draft again",
        trigger: NAME_INPUT,
        run: () => {
            // Typed, not yet applied: an input event without the change event a blur or Enter would send.
            const input = document.querySelector(NAME_INPUT);
            input.focus();
            if (document.activeElement !== input) {
                throw new Error("The draft's name takes no focus.");
            }
            input.value = HELD_DRAFT;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form, with the typed name, under the banner; Show it, the focus left in the name",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form, with the typed name, under the banner; Show it, the focus left in the name",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting .o_ai_assistant_draft_show`,
        run: () => {
            checkFormKept(HELD_DRAFT);
            if (!document.activeElement.matches(NAME_INPUT)) {
                throw new Error("The draft's name lost the focus.");
            }
            // Clicked from here: a pointer would move the focus, and apply the typed name, before Show runs.
            document.querySelector(`${BANNER} .o_ai_assistant_draft_show`).click();
        },
    },
    {
        content: "Once the typed name is saved, the draft loads, the form on screen taking no input",
        trigger: "body.o_ai_assistant_tour_load_held",
    },
    {
        content: "Once the typed name is saved, the draft loads, the form on screen taking no input",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form[inert] .o_field_widget[name=name] .o_input",
        run: () => {
            if (document.activeElement.closest(".o_ai_assistant_draft_form")) {
                throw new Error("The draft that loads keeps the focus.");
            }
            releaseDraftLoad();
        },
    },
    {
        content: "Once loaded, the form takes input again, as saved, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${HELD_DRAFT}")`,
        run: () => checkNoBanner(),
    },
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: "clear",
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, which cannot save the draft",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: "click",
    },
    {
        content: "The question stays in the composer, unsent, the draft's name marked invalid",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
    },
    {
        content: "The question stays in the composer, unsent, the draft's name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] .o_input",
        run: () => {
            const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input");
            if (input.value !== SENT_QUESTION || document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
                throw new Error("A question was sent while its draft could not be saved.");
            }
        },
    },
    {
        content: "Name the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${SENT_DRAFT}`,
    },
    {
        content: "Send the question, which saves the draft first",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: "click",
    },
    {
        content: "The question is sent",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
    },
    {
        content: "The question is sent",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question:contains("${SENT_QUESTION}")`,
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_send_while_saving_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Attach a file to a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => attachFile("parts.csv"),
    },
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_file",
    },
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${SAVING_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, which saves the draft first, the save held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While it is sent, its file cannot be removed; write the next question",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_file_remove[disabled]",
    },
    {
        content: "While it is sent, its file cannot be removed; write the next question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(NEXT_QUESTION),
    },
    {
        content: "The draft is saved",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${NEXT_QUESTION}")`,
        run: () => releaseDraftSave(),
    },
    {
        content: "The question goes as it was sent, with its file",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
        run: () => {
            const questions = [...document.querySelectorAll(".o_ai_assistant_app .o_ai_assistant_question")];
            const bubble = questions[questions.length - 1];
            const file = bubble.querySelector(".o_ai_assistant_question_file");
            const nodes = [...bubble.childNodes].filter((node) => node !== file);
            const question = nodes.map((node) => node.textContent).join("").trim();
            const composer = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input").value;
            const faults = [];
            if (question !== SENT_QUESTION) {
                faults.push(`the question went as "${question}"`);
            }
            if (file?.textContent.trim() !== "parts.csv") {
                faults.push("the question went without its file");
            }
            if (composer !== NEXT_QUESTION) {
                faults.push(`the composer holds "${composer}"`);
            }
            if (faults.length) {
                throw new Error(`A question sent while the draft saved: ${faults.join(", ")}.`);
            }
        },
    },
],
});

function checkTexts(selector, expected) {
    const texts = [...document.querySelectorAll(`.o_ai_assistant_app .o_ai_assistant_intro ${selector}`)].map(
        (element) => element.textContent.trim()
    );
    if (JSON.stringify(texts) !== JSON.stringify(expected)) {
        throw new Error(`The intro shows ${JSON.stringify(texts)} as ${selector}, not ${JSON.stringify(expected)}.`);
    }
}

/** Check that the example buttons of `intro` are a group labelled by its own "Try:"; return that label's id. */
function checkExamplesGroup(intro) {
    const group = intro.querySelector(".o_ai_assistant_examples");
    const labelId = group?.getAttribute("aria-labelledby");
    const label = labelId && document.getElementById(labelId);
    if (
        group?.getAttribute("role") !== "group" ||
        !label ||
        !intro.contains(label) ||
        label.textContent.trim() !== "Try:" ||
        document.querySelectorAll(`[id="${labelId}"]`).length !== 1
    ) {
        throw new Error(`The examples are not a group labelled by their intro's own "Try:" (${labelId}).`);
    }
    if (group.querySelectorAll(".o_ai_assistant_example").length !== EXAMPLES.length) {
        throw new Error("The examples' group does not hold every example.");
    }
    return labelId;
}

function checkIntro() {
    const firstHeading = document.querySelector("h1, h2, h3, h4, h5, h6");
    if (firstHeading?.tagName !== "H1" || !firstHeading.matches(".o_ai_assistant_app .o_ai_assistant_intro_label")) {
        throw new Error(`The page's first heading is ${firstHeading?.outerHTML}, not the intro's h1.`);
    }
    checkTexts(".o_ai_assistant_intro_text", [INTRO]);
    checkTexts("ol li", STEPS);
    checkTexts(".o_ai_assistant_try", ["Try:"]);
    checkTexts(".o_ai_assistant_example", EXAMPLES);
    checkTexts(".o_ai_assistant_mode_link", [`${LINK.label} ${NEW_TAB_HINT}`]);
    const link = document.querySelector(".o_ai_assistant_app .o_ai_assistant_mode_link");
    if (link.getAttribute("href") !== LINK.url || link.target !== "_blank" || link.rel !== "noopener") {
        throw new Error("The link does not open the mode's page in a new tab.");
    }
    const hint = link.querySelector(".visually-hidden");
    if (hint?.textContent.trim() !== NEW_TAB_HINT || link.querySelector(".fa").getAttribute("aria-hidden") !== "true") {
        throw new Error("The link tells only by its icon that it opens a new tab.");
    }
    const hintRect = hint.getBoundingClientRect();
    if (hintRect.width > 1 || hintRect.height > 1) {
        throw new Error(`The link's hint for screen readers shows, ${hintRect.width}x${hintRect.height} px.`);
    }
    checkExamplesGroup(document.querySelector(".o_ai_assistant_app .o_ai_assistant_intro"));
    const thread = document.querySelector(".o_ai_assistant_app .o_ai_assistant_thread");
    if (thread.textContent.includes(GENERAL_LINE) || thread.querySelector(".o_ai_assistant_empty .fa-comments-o")) {
        throw new Error("A mode with an intro shows the app's own empty chat.");
    }
    checkNoSidewaysScroll();
    // The tour's own tooltip, beside its trigger, may reach past the edge: only the intro's elements count.
    // A visually hidden text is clipped to a pixel, so it is wider than its box by design.
    const messages = thread.querySelector(".o_ai_assistant_messages");
    const right = messages.getBoundingClientRect().left + messages.clientWidth;
    const intro = messages.querySelector(".o_ai_assistant_intro");
    const wideElements = [intro, ...intro.querySelectorAll("*")].filter(
        (element) =>
            !element.closest(".o_tooltip, .visually-hidden") &&
            (element.getBoundingClientRect().right > right + 0.5 || element.scrollWidth > element.clientWidth + 1)
    );
    if (wideElements.length) {
        const classes = wideElements.map((element) => element.className).join(", ");
        throw new Error(`The intro reaches past the chat's edge: ${classes}.`);
    }
}

/**
 * Go to the link's visually hidden hint as find-in-page or a screen reader does, on a chat too short for the
 * intro (a phone held sideways): only the messages may scroll, as the boxes around them cannot scroll back.
 */
function checkHintScrollsWithMessages() {
    const messages = document.querySelector(".o_ai_assistant_app .o_ai_assistant_messages");
    if (messages.classList.contains("o_tooltip_parent")) {
        throw new Error("The tour's tooltip positions the messages: trigger this check outside them.");
    }
    const hint = messages.querySelector(".o_ai_assistant_mode_link .visually-hidden");
    const chat = messages.closest(".o_ai_assistant_chat");
    chat.style.maxHeight = "200px";
    hint.scrollIntoView();
    const scrolledBoxes = [];
    for (let box = messages.parentElement; box; box = box.parentElement) {
        if (box.scrollTop) {
            scrolledBoxes.push(`${box.tagName}.${box.classList[0]} by ${box.scrollTop} px`);
        }
    }
    chat.style.maxHeight = "";
    messages.scrollTop = 0;
    if (scrolledBoxes.length) {
        throw new Error(`Going to the link's hint scrolls a box around the messages: ${scrolledBoxes.join(", ")}.`);
    }
}

const goToTheHint = [
    {
        content: "Going to the link's hidden hint scrolls the messages alone",
        trigger: ".o_ai_assistant_app .o_ai_assistant_intro .o_ai_assistant_mode_link",
    },
    {
        content: "Going to the link's hidden hint scrolls the messages alone",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: checkHintScrollsWithMessages,
    },
];

function checkExampleInComposerOnly() {
    const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input");
    if (document.activeElement !== input) {
        throw new Error("The composer is not focused after an example was picked.");
    }
    if (
        !document.querySelector(".o_ai_assistant_app .o_ai_assistant_intro") ||
        document.querySelector(".o_ai_assistant_app .o_ai_assistant_question")
    ) {
        throw new Error("Picking an example sent it.");
    }
}

const pickAnExample = [
    {
        content: "Pick an example",
        trigger: `.o_ai_assistant_app .o_ai_assistant_example:contains("${EXAMPLES[1]}")`,
        run: (actions) => {
            const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input");
            // A desktop focuses the composer as the chat opens: blurred, only the pick can focus it again.
            document.activeElement.blur();
            if (document.activeElement === input) {
                throw new Error("The composer kept the focus before an example was picked.");
            }
            actions.click();
            // The tour notices no change of a textarea's value: a class on the body wakes it once one is there.
            const markFilled = () =>
                input.value
                    ? document.body.classList.add("o_ai_assistant_tour_example_picked")
                    : requestAnimationFrame(markFilled);
            requestAnimationFrame(markFilled);
        },
    },
    {
        content: "The example is in the composer, focused and not sent",
        trigger: "body.o_ai_assistant_tour_example_picked",
    },
    {
        content: "The example is in the composer, focused and not sent",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${EXAMPLES[1]}")`,
        run: checkExampleInComposerOnly,
    },
];

/**
 * Mount a second thread in the mode below the app, as a second chat on the screen: each intro must label its
 * examples by its own "Try:". The quick panel, the other thread the web client shows, has no mode to introduce.
 */
async function checkSecondThread() {
    const { env } = odoo.__WOWL_DEBUG__.root;
    const mode = await env.services.orm.call("ai.conversation", "app_mode", [], { mode: MODE_KEY });
    const target = document.createElement("div");
    document.body.append(target);
    // The config of web's start.js, so templates and translations behave as in the web client.
    const app = new App(AiAssistantThread, {
        env,
        getTemplate,
        dev: env.debug,
        translatableAttributes: ["data-tooltip"],
        translateFn: _t,
        props: { conversationId: false, mode, onAsked: () => {}, onOpenReport: () => {} },
    });
    try {
        await app.mount(target);
        const labelIds = [...document.querySelectorAll(".o_ai_assistant_intro")].map(checkExamplesGroup);
        if (labelIds.length !== 2 || labelIds[0] === labelIds[1]) {
            throw new Error(`Two threads label their examples by the ids ${JSON.stringify(labelIds)}.`);
        }
    } finally {
        app.destroy();
        target.remove();
    }
    document.body.classList.add("o_ai_assistant_tour_second_thread_checked");
}

registry.category("web_tour.tours").add("ai_assistant_mode_intro_tour", {
    steps: () => [
    {
        content: "A new chat beside the list introduces the mode",
        trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar",
    },
    {
        content: "A new chat beside the list introduces the mode",
        trigger: '.o_ai_assistant_app .o_ai_assistant_intro .o_ai_assistant_intro_label:contains("Test drafting")',
        run: checkIntro,
    },
    ...goToTheHint,
    {
        content: "A second thread in the mode labels its examples by its own Try",
        trigger: ".o_ai_assistant_app .o_ai_assistant_intro",
        run: checkSecondThread,
    },
    // A tour does not wait for a step's async run: the next step waits for the check to end.
    {
        content: "The second thread's check is done",
        trigger: "body.o_ai_assistant_tour_second_thread_checked",
    },
    ...pickAnExample,
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_plain_tour", {
    steps: () => [
    {
        content: "A new chat in a mode without an intro shows the icon and the mode's name alone",
        trigger: '.o_ai_assistant_app .o_ai_assistant_empty .o_ai_assistant_mode_name:contains("Test plain")',
        run: () => {
            const empty = document.querySelector(".o_ai_assistant_app .o_ai_assistant_empty");
            if (!empty.querySelector(".fa-comments-o") || empty.textContent.trim() !== "Test plain") {
                throw new Error("The empty chat shows more than the icon and the mode's name.");
            }
            const introParts = ".o_ai_assistant_intro, .o_ai_assistant_steps, .o_ai_assistant_example";
            if (document.querySelector(`.o_ai_assistant_app :is(${introParts})`)) {
                throw new Error("A mode without an intro shows steps or examples.");
            }
        },
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_send_while_reloading_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Give the draft a name the server refuses",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${TAKEN_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "A tool sets the draft again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => setDraft(DRAFT, "o_ai_assistant_tour_draft_set"),
    },
    {
        content: "Show it, which saves the form first, the save held",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "Show it, which saves the form first, the save held",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "Send the question while the draft saves",
        trigger: "body.o_ai_assistant_tour_save_held",
    },
    {
        content: "Send the question while the draft saves",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: "click",
    },
    {
        content: "The save goes on",
        trigger: "body.o_ai_assistant_tour_save_held",
        run: () => releaseDraftSave(),
    },
    {
        content: "The server refuses it: stay on the draft",
        trigger: '.o_error_dialog .btn:contains("Stay here")',
        run: "click",
    },
    {
        content: "The draft keeps its changes and the banner and takes input, the question unsent, the draft saved once",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
    },
    {
        content: "The draft keeps its changes and the banner and takes input, the question unsent, the draft saved once",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${TAKEN_DRAFT}")`,
        run: () => {
            const composer = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input").value;
            const faults = [];
            if (!document.querySelector(BANNER)) {
                faults.push("the banner is gone");
            }
            if (document.querySelector(".modal")) {
                faults.push("a dialog is open");
            }
            if (draftWrites.length !== 1) {
                faults.push(`the draft was saved ${draftWrites.length} times`);
            }
            if (isAskedWhileSaving || document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
                faults.push("the question was sent");
            }
            if (composer !== SENT_QUESTION) {
                faults.push(`the composer holds "${composer}"`);
            }
            if (faults.length) {
                throw new Error(`A question sent while Show saved the draft: ${faults.join(", ")}.`);
            }
        },
    },
    {
        content: "Discard the draft's changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: "click",
    },
    {
        content: "The draft the tool set shows as stored, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_reload_while_sending_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${SAVING_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, which saves the draft first, the save held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While the draft saves, it takes no input; a tool sets the draft again",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => {
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The draft waits under the banner while the save runs; the save goes on",
        trigger: "body.o_ai_assistant_tour_draft_set .o_ai_assistant_app .o_ai_assistant_draft_form[inert] .o_ai_assistant_draft_waiting",
        run: () => {
            checkFormKept(SAVING_DRAFT);
            releaseDraftSave();
        },
    },
    {
        content: "Once saved, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The question is sent, and the draft shows as saved, saved once, with no banner",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
    },
    {
        content: "The question is sent, and the draft shows as saved, saved once, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${SAVING_DRAFT}")`,
        run: () => {
            checkNoBanner();
            if (draftWrites.length !== 1) {
                throw new Error(`The draft was saved ${draftWrites.length} times, not once.`);
            }
        },
    },
],
});

// The conversation's draft as stored stays the same contact: the app's lists, reloaded once a question is sent,
// would bring it back.
registry.category("web_tour.tours").add("ai_assistant_mode_kept_draft_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Name the draft",
        trigger: NAME_INPUT,
        run: `edit ${FIXED_DRAFT}`,
    },
    {
        content: "A tool sets the draft again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form, with its name, under the banner, and takes input",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form, with its name, under the banner, and takes input",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => checkFormKept(FIXED_DRAFT),
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, which saves the draft first, the save held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While the draft saves, with its fixed name, it takes no input",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => {
            if (draftWrites.length !== 1 || !draftWrites[0].includes(FIXED_DRAFT)) {
                throw new Error(`The question's save went as ${draftWrites.join(", ")}.`);
            }
            releaseDraftSave();
        },
    },
    {
        content: "Once saved, the draft the tool set loads, the pane taking no input meanwhile",
        trigger: "body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, as saved, with no banner, and the question is sent",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
    },
    {
        content: "The pane shows it, as saved, with no banner, and the question is sent",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${FIXED_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

const DRAFT_BUTTON_SELECTOR = `${PANE} .o_form_statusbar button[name=${DRAFT_BUTTON}]`;

// The draft's form has a button the test adds to the contact's form.
registry.category("web_tour.tours").add("ai_assistant_mode_button_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Name the draft",
        trigger: NAME_INPUT,
        run: `edit ${PRESSED_DRAFT}`,
    },
    {
        content: "Press the form's button, which saves the draft first, the save held",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While the draft saves, with its new name, it takes no input",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => {
            if (draftWrites.length !== 1 || !draftWrites[0].includes(PRESSED_DRAFT)) {
                throw new Error(`The button's save went as ${draftWrites.join(", ")}.`);
            }
            releaseDraftSave();
        },
    },
    {
        content: "Once the button has run, the pane takes input again; name the draft again",
        trigger: `${DRAFT_BUTTON_SELECTOR}:not([disabled])`,
    },
    {
        content: "Once the button has run, the pane takes input again; name the draft again",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${PRESSED_DRAFT}")`,
        run: `edit ${PRESSED_AGAIN_DRAFT}`,
    },
    {
        content: "Press the form's button again, its method held",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: (actions) => {
            holdButtonMethod();
            actions.click();
        },
    },
    {
        content: "While the button's method runs, the pane takes input; a tool sets the draft again",
        trigger: "body.o_ai_assistant_tour_button_held .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert])",
        run: () => {
            holdDraftLoad();
            return setDraft(PRESSED_AGAIN_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form under the banner; the button's method runs",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form under the banner; the button's method runs",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => {
            checkFormKept(PRESSED_AGAIN_DRAFT);
            markAnswered(['"model":"res.partner"', '"method":"web_read"'], "o_ai_assistant_tour_record_reloaded");
            releaseButtonMethod();
        },
    },
    {
        content: "Its form reloads the record, the banner staying; Show the draft the tool set",
        trigger: `body.o_ai_assistant_tour_record_reloaded ${DRAFT_BUTTON_SELECTOR}:not([disabled])`,
    },
    {
        content: "Its form reloads the record, the banner staying; Show the draft the tool set",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: (actions) => {
            checkFormKept(PRESSED_AGAIN_DRAFT);
            actions.click();
        },
    },
    {
        content: "Show loads it, the pane taking no input meanwhile",
        trigger: "body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it and takes input again, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${PRESSED_AGAIN_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// The draft's form has a button the test adds to the contact's form, whose context fails to evaluate: Odoo calls no
// afterExecuteActionButton for it.
registry.category("web_tour.tours").add("ai_assistant_mode_button_broken_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Press the form's button, which fails before its action runs",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: (actions) => {
            catchConsoleError(
                (args) => args.some((arg) => String(arg).includes("Can not evaluate python expression")),
                "o_ai_assistant_tour_button_error_logged"
            );
            actions.click();
        },
    },
    {
        content: "Odoo shows the error",
        trigger: "body.o_ai_assistant_tour_button_error_logged",
    },
    {
        content: "Odoo shows the error",
        trigger: ".o_error_dialog .o-default-button",
        run: "click",
    },
    {
        content: "The pane takes input; a tool sets another draft",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "The pane takes input; a tool sets another draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input",
        run: () => {
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The button runs still for the pane: the draft waits under the banner; Show it",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The button runs still for the pane: the draft waits under the banner; Show it",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting .o_ai_assistant_draft_show`,
        run: (actions) => {
            checkFormKept(DRAFT);
            actions.click();
        },
    },
    {
        content: "Show loads it",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner; a tool sets the first draft again",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => {
            checkNoBanner();
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set_again");
        },
    },
    {
        content: "The new form runs no button: the pane, idle, loads the draft by itself",
        trigger: "body.o_ai_assistant_tour_draft_set_again",
    },
    {
        content: "The new form runs no button: the pane, idle, loads the draft by itself",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

const KEEP_BUTTON_SELECTOR = `${PANE} .o_form_statusbar button:contains("Keep")`;

// The draft's form has two buttons the test adds to the contact's form: Press, which calls a method, and Keep, a
// special="save" button.
registry.category("web_tour.tours").add("ai_assistant_mode_button_save_fails_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Empty the draft's name, which it requires",
        trigger: NAME_INPUT,
        run: "clear",
    },
    {
        content: "Press the form's button, which cannot save the draft",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: "click",
    },
    {
        content: "The draft's name is marked invalid, and the pane takes input; name the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget.o_field_invalid[name=name] .o_input",
        run: `edit ${FIXED_DRAFT}`,
    },
    {
        content: "Save it",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: (actions) => {
            markAnswered(['"model":"res.partner"', '"method":"web_save"'], "o_ai_assistant_tour_saved");
            actions.click();
        },
    },
    {
        content: "Once saved, a tool sets another draft",
        trigger: "body.o_ai_assistant_tour_saved .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert])",
        run: () => {
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The button whose save failed runs no more: the pane, idle, loads the draft by itself",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The button whose save failed runs no more: the pane, idle, loads the draft by itself",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner; edit it",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: (actions) => {
            checkNoBanner();
            actions.edit(`${OTHER_DRAFT} Edited`);
        },
    },
    {
        content: "A tool sets the first draft again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            holdDraftLoad();
            return setDraft(FIXED_DRAFT, "o_ai_assistant_tour_first_draft_set");
        },
    },
    {
        content: "The pane keeps the form under the banner; press Keep, the form's own save button",
        trigger: `body.o_ai_assistant_tour_first_draft_set ${BANNER}`,
    },
    {
        content: "The pane keeps the form under the banner; press Keep, the form's own save button",
        trigger: KEEP_BUTTON_SELECTOR,
        run: (actions) => {
            checkFormKept(`${OTHER_DRAFT} Edited`);
            actions.click();
        },
    },
    {
        content: "Once Keep has saved the draft, the draft the tool set loads by itself",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${FIXED_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// The draft's form has a button the test adds to the contact's form, whose context fails to evaluate; the
// conversation "Draft that." has OTHER_DRAFT as its draft.
registry.category("web_tour.tours").add("ai_assistant_mode_switch_while_button_runs_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Press the form's button, which fails before its action runs and so runs still for the pane",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: (actions) => {
            catchConsoleError(
                (args) => args.some((arg) => String(arg).includes("Can not evaluate python expression")),
                "o_ai_assistant_tour_button_error_logged"
            );
            actions.click();
        },
    },
    {
        content: "Odoo shows the error",
        trigger: "body.o_ai_assistant_tour_button_error_logged",
    },
    {
        content: "Odoo shows the error",
        trigger: ".o_error_dialog .o-default-button",
        run: "click",
    },
    {
        content: "Open the other conversation",
        trigger: "body:not(:has(.modal)) .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert])",
    },
    {
        content: "Open the other conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: (actions) => {
            countDraftLeaves();
            actions.click();
        },
    },
    {
        content: "The pane shows that conversation's draft, with no banner, the form before left by the app's save alone",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft that.")',
    },
    {
        content: "The pane shows that conversation's draft, with no banner, the form before left by the app's save alone",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => {
            checkNoBanner();
            if (draftLeaves !== 1) {
                throw new Error(`The draft's form was left ${draftLeaves} times on the way to another conversation.`);
            }
        },
    },
],
});

// The draft's form has two header buttons the test adds to the contact's form: Press, which calls a method, and
// Drop, a special="cancel" button.
registry.category("web_tour.tours").add("ai_assistant_mode_cancel_button_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Press the form's button, its method held",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: (actions) => {
            holdButtonMethod();
            actions.click();
        },
    },
    {
        content: "While the button's method runs, a tool sets another draft",
        trigger: "body.o_ai_assistant_tour_button_held .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert])",
        run: () => {
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form under the banner; the button's method runs",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form under the banner; the button's method runs",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => {
            markAnswered(['"model":"res.partner"', '"method":"web_read"'], "o_ai_assistant_tour_record_reloaded");
            releaseButtonMethod();
        },
    },
    {
        content: "Once its form has reloaded the record, the clean form stays under the banner; press Drop",
        trigger: `body.o_ai_assistant_tour_record_reloaded ${DRAFT_BUTTON_SELECTOR}:not([disabled])`,
    },
    {
        content: "Once its form has reloaded the record, the clean form stays under the banner; press Drop",
        trigger: `${PANE} .o_form_statusbar button:contains("Drop")`,
        run: (actions) => {
            checkFormKept(DRAFT);
            actions.click();
        },
    },
    {
        content: "Drop, as Discard, loads the draft that waits",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
    {
        content: "Type a name in it, and a tool sets the first draft again",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: (actions) => {
            actions.edit(EDITED_DRAFT);
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set_again");
        },
    },
    {
        content: "The form keeps the typed name under the banner; press Drop",
        trigger: "body.o_ai_assistant_tour_draft_set_again .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
    },
    {
        content: "The form keeps the typed name under the banner; press Drop",
        trigger: `${PANE} .o_form_statusbar button:contains("Drop")`,
        run: (actions) => {
            const shownName = document.querySelector(NAME_INPUT).value;
            if (shownName !== EDITED_DRAFT) {
                throw new Error(`The form under the banner holds "${shownName}".`);
            }
            actions.click();
        },
    },
    {
        content: "Drop drops the typed name and loads the draft that waits, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// The conversation "Draft that." has OTHER_DRAFT as its draft, and the answer of "Draft it." may be retried.
registry.category("web_tour.tours").add("ai_assistant_mode_switch_while_asking_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Retry the question, the request held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_retry", "retry");
            actions.click();
        },
    },
    {
        content: "While it is asked again, open the other conversation",
        trigger: "body.o_ai_assistant_tour_retry_held",
    },
    {
        content: "While it is asked again, open the other conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: "click",
    },
    {
        content: "Type in its draft",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft that.")',
    },
    {
        content: "Type in its draft",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: `edit ${RETRY_TYPED_DRAFT}`,
    },
    {
        content: "The question is asked again",
        trigger: `${NAME_INPUT}:value("${RETRY_TYPED_DRAFT}")`,
        run: () => {
            markAnswered(['"method":"app_conversations"'], "o_ai_assistant_tour_retry_listed");
            releaseAsk();
        },
    },
    {
        content: "The app stays on the conversation opened, with its own messages and what was typed in its draft",
        trigger: "body.o_ai_assistant_tour_retry_listed",
    },
    {
        content: "The app stays on the conversation opened, with its own messages and what was typed in its draft",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation.active:contains("Draft that.")',
        run: () => checkStayedOn("Draft that.", RETRY_TYPED_DRAFT, "Draft it."),
    },
    {
        content: "Write a question there",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, which saves the draft first, the question's request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, open the first conversation",
        trigger: "body.o_ai_assistant_tour_ask_held",
    },
    {
        content: "While it is sent, open the first conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft it.")',
        run: "click",
    },
    {
        content: "Type in its draft",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft it.")',
    },
    {
        content: "Type in its draft",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: `edit ${SEND_TYPED_DRAFT}`,
    },
    {
        content: "The question is sent",
        trigger: `${NAME_INPUT}:value("${SEND_TYPED_DRAFT}")`,
        run: () => {
            markAnswered(['"method":"app_conversations"'], "o_ai_assistant_tour_ask_listed");
            releaseAsk();
        },
    },
    {
        content: "The app stays on the conversation opened, with its own messages and what was typed in its draft",
        trigger: "body.o_ai_assistant_tour_ask_listed",
    },
    {
        content: "The app stays on the conversation opened, with its own messages and what was typed in its draft",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation.active:contains("Draft it.")',
        run: () => checkStayedOn("Draft it.", SEND_TYPED_DRAFT, SENT_QUESTION),
    },
    {
        content: "Start a new chat, which saves the draft first",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "Write its first question",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("New chat")',
    },
    {
        content: "Write its first question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(NEXT_QUESTION),
    },
    {
        content: "Send it, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "first_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, open the other conversation",
        trigger: "body.o_ai_assistant_tour_first_ask_held",
    },
    {
        content: "While it is sent, open the other conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: "click",
    },
    {
        content: "Its draft was saved when the question before was sent; type in it",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft that.")',
    },
    {
        content: "Its draft was saved when the question before was sent; type in it",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${RETRY_TYPED_DRAFT}")`,
        run: `edit ${NEW_CHAT_TYPED_DRAFT}`,
    },
    {
        content: "The new chat's question is sent",
        trigger: `${NAME_INPUT}:value("${NEW_CHAT_TYPED_DRAFT}")`,
        run: () => {
            markAnswered(['"method":"app_conversations"'], "o_ai_assistant_tour_first_ask_listed");
            releaseAsk();
        },
    },
    {
        content: "The app stays on the conversation opened, with what was typed in its draft, and lists the new one",
        trigger: 'body.o_ai_assistant_tour_first_ask_listed .o_ai_assistant_conversation.active:contains("Draft that.")',
    },
    {
        content: "The app stays on the conversation opened, with what was typed in its draft, and lists the new one",
        trigger: `.o_ai_assistant_app .o_ai_assistant_conversation button:contains("${NEXT_QUESTION}")`,
        run: () => checkStayedOn("Draft that.", NEW_CHAT_TYPED_DRAFT, NEXT_QUESTION),
    },
    {
        content: "Open the new one, which saves the draft first",
        trigger: `.o_ai_assistant_app .o_ai_assistant_conversation button:contains("${NEXT_QUESTION}")`,
        run: "click",
    },
    {
        content: "It shows its question",
        trigger: `.o_ai_assistant_conversation.active:contains("${NEXT_QUESTION}")`,
    },
    {
        content: "It shows its question",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question:contains("${NEXT_QUESTION}")`,
    },
],
});

/** The texts of the questions the app's thread shows. */
function shownQuestions() {
    return [...document.querySelectorAll(".o_ai_assistant_app .o_ai_assistant_question")].map((question) =>
        question.textContent.trim()
    );
}

/** Fail unless the app shows a new chat: no conversation open and no question. */
function checkNewChatKept() {
    const faults = [];
    const title = document.querySelector(".o_ai_assistant_app .o_ai_assistant_title").textContent.trim();
    if (title !== "New chat") {
        faults.push(`it shows "${title}"`);
    }
    if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_conversation.active")) {
        faults.push("a conversation is open");
    }
    if (shownQuestions().length) {
        faults.push(`its thread shows ${shownQuestions().join(", ")}`);
    }
    if (faults.length) {
        throw new Error(`The new chat started while a question was sent: ${faults.join(", ")}.`);
    }
}

// The conversation "Draft that." has OTHER_DRAFT as its draft.
registry.category("web_tour.tours").add("ai_assistant_mode_new_chat_while_asking_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "Write its first question",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("New chat")',
    },
    {
        content: "Write its first question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, open the other conversation",
        trigger: "body.o_ai_assistant_tour_ask_held",
    },
    {
        content: "While it is sent, open the other conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: "click",
    },
    {
        content: "Once it shows, start another new chat",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
    },
    {
        content: "Once it shows, start another new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "Once it shows, the question is sent",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("New chat")',
        run: () => {
            markAnswered(['"method":"app_conversations"'], "o_ai_assistant_tour_ask_listed");
            releaseAsk();
        },
    },
    {
        content: "The app lists the conversation the question started",
        trigger: "body.o_ai_assistant_tour_ask_listed",
    },
    {
        content: "The app lists the conversation the question started",
        trigger: `.o_ai_assistant_app .o_ai_assistant_conversation button:contains("${SENT_QUESTION}")`,
        run: () => setTimeout(() => document.body.classList.add("o_ai_assistant_tour_ask_settled"), 500),
    },
    {
        content: "It stays on the second new chat, empty",
        trigger: "body.o_ai_assistant_tour_ask_settled .o_ai_assistant_app .o_ai_assistant_question_input",
        run: () => checkNewChatKept(),
    },
    {
        content: "Write a question there",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(NEXT_QUESTION),
    },
    {
        content: "Send it",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: "click",
    },
    {
        content: "It starts a conversation of its own, which the app opens with that question alone",
        trigger: `.o_ai_assistant_conversation.active:contains("${NEXT_QUESTION}")`,
    },
    {
        content: "It starts a conversation of its own, which the app opens with that question alone",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question:contains("${NEXT_QUESTION}")`,
        run: () => {
            if (shownQuestions().join() !== NEXT_QUESTION) {
                throw new Error(`The new chat's conversation shows ${shownQuestions().join(", ")}.`);
            }
        },
    },
],
});

/** The steps that find, once, the warning titled `title` that holds `question`, whole, beside Odoo's dialog of the
 * failed request when `hasDialog`, and still there past a notification's own time when `isSticky`; close the dialog,
 * run `afterDialog`, then close the warning. */
export function noticeSteps(title, question, { hasDialog = true, isSticky = false, afterDialog = [] } = {}) {
    // Odoo 19 writes a notification's title in its content, before its message: "Title. message".
    const notice = `.o_notification:has(.o_notification_content:contains('${title}. '))`;
    const checkOnce = () => {
        const notices = [...document.querySelectorAll(".o_notification")].filter((el) =>
            el.querySelector(".o_notification_content")?.textContent.trim().startsWith(`${title}. `)
        );
        const content = notices[0]?.querySelector(".o_notification_content")?.textContent.trim();
        if (notices.length !== 1 || content !== `${title}. ${question}`) {
            throw new Error(`${notices.length} notices "${title}", the first holding "${content}".`);
        }
        const contentStyle = getComputedStyle(notices[0].querySelector(".o_notification_content"));
        if (contentStyle.whiteSpace !== "pre-line" || contentStyle.overflowY !== "auto" || contentStyle.maxHeight === "none") {
            throw new Error("The notice does not keep the question's line breaks, scrolling a long one.");
        }
        if (isSticky) {
            document.body.classList.remove("o_ai_assistant_tour_notice_waited");
            // Past the 4 seconds a notification that is not sticky stays.
            setTimeout(() => document.body.classList.add("o_ai_assistant_tour_notice_waited"), 4500);
        }
    };
    const steps = hasDialog
        ? [
              {
                  content: `Odoo shows the failure, and the thread says: ${title}`,
                  trigger: notice,
              },
              {
                  content: `Odoo shows the failure, and the thread says: ${title}`,
                  trigger: `.o_error_dialog:contains("${ASK_REFUSAL}")`,
                  run: checkOnce,
              },
              {
                  content: "Close Odoo's dialog of the failure",
                  trigger: ".modal .o-default-button",
                  run: "click",
              },
          ]
        : [{
            content: `The thread says: ${title}`,
            trigger: notice,
            run: checkOnce,
        }];
    steps.push(...afterDialog);
    if (isSticky) {
        steps.push({
            content: "It stays on screen",
            trigger: `body.o_ai_assistant_tour_notice_waited ${notice}`,
            run: () => {},
        });
    }
    steps.push(
        { content: "Close it", trigger: `body:not(:has(.modal)) ${notice} .o_notification_close`, run: "click" },
        // A tour runs no action on its last step: this check, after the click, ends it.
        { content: "It is closed", trigger: `body:not(:has(${notice}))` }
    );
    return steps;
}

/** The steps that find the warning `title` holding SENT_QUESTION beside Odoo's dialog of the failed request, close
 * both, and find the app still on the conversation titled `chatTitle`, the question in the composer. */
function saidNotSent(title, chatTitle, options) {
    return [
        ...noticeSteps(title, SENT_QUESTION, options),
        {
            content: "The app stays where the employee went, the question in the composer",
            trigger: `body:not(:has(.modal)) .o_ai_assistant_app .o_ai_assistant_title:contains("${chatTitle}")`,
        },
        {
            content: "The app stays where the employee went, the question in the composer",
            trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${SENT_QUESTION}")`,
        },
    ];
}

// Every question and retry fails with ASK_REFUSAL; the conversation "Draft that." has OTHER_DRAFT as its draft, and
// the answer of "Draft it." may be retried.
registry.category("web_tour.tours").add("ai_assistant_mode_failed_ask_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: "click",
    },
    {
        content: "Odoo shows the failure; the app says no more, the employee still where they asked; close it",
        trigger: `.o_error_dialog:contains("${ASK_REFUSAL}")`,
    },
    {
        content: "Odoo shows the failure; the app says no more, the employee still where they asked; close it",
        trigger: ".o-default-button",
        run: (actions) => {
            if (document.querySelector(".o_notification")) {
                throw new Error("A question that failed where it was asked is said not sent.");
            }
            actions.click();
        },
    },
    {
        content: "Retry the answer, the request held",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "Retry the answer, the request held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_retry", "retry");
            actions.click();
        },
    },
    {
        content: "While it is asked again, open the other conversation",
        trigger: "body.o_ai_assistant_tour_retry_held",
    },
    {
        content: "While it is asked again, open the other conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: "click",
    },
    {
        content: "Once it shows, the retry fails",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft that.")',
    },
    {
        content: "Once it shows, the retry fails",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => releaseAsk(),
    },
    ...noticeSteps('The question for "Draft it." was not sent', "Draft it."),
    {
        content: "The app stays where the employee went, the question in the composer",
        trigger: `body:not(:has(.modal)) .o_ai_assistant_app .o_ai_assistant_title:contains("Draft that.")`,
    },
    {
        content: "The app stays where the employee went, the question in the composer",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${SENT_QUESTION}")`,
    },
    {
        content: "Send the question left in the composer, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, start a new chat",
        trigger: "body.o_ai_assistant_tour_ask_held",
    },
    {
        content: "While it is sent, start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "Once it shows, the question fails",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("New chat")',
        run: () => releaseAsk(),
    },
    ...saidNotSent('The question for "Draft that." was not sent', "New chat"),
    {
        content: "Send it from the new chat, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "first_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, open the first conversation",
        trigger: "body.o_ai_assistant_tour_first_ask_held",
    },
    {
        content: "While it is sent, open the first conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft it.")',
        run: "click",
    },
    {
        content: "Once it shows, the question fails",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft it.")',
    },
    {
        content: "Once it shows, the question fails",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: () => releaseAsk(),
    },
    ...saidNotSent("The question for a new chat was not sent", "Draft it."),
    {
        content: "Send it again, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "moving_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, open the other conversation, its messages held",
        trigger: "body.o_ai_assistant_tour_moving_ask_held",
    },
    {
        content: "While it is sent, open the other conversation, its messages held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: (actions) => {
            releaseMessages = holdMethodCall("app_messages", "moving_messages");
            actions.click();
        },
    },
    {
        content: "While its messages load, the question fails",
        trigger: "body.o_ai_assistant_tour_moving_messages_held",
        run: () => releaseAsk(),
    },
    ...noticeSteps('The question for "Draft it." was not sent', SENT_QUESTION),
    {
        content: "Its messages come",
        trigger: "body:not(:has(.modal))",
        run: () => releaseMessages(),
    },
    {
        content: "The app is on the other conversation, the question in the composer",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("Draft that.")',
    },
    {
        content: "The app is on the other conversation, the question in the composer",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${SENT_QUESTION}")`,
    },
    {
        content: "Send it, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "leaving_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, type a name in the draft",
        trigger: "body.o_ai_assistant_tour_leaving_ask_held",
    },
    {
        content: "While it is sent, type a name in the draft",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input`,
        run: `edit ${EDITED_DRAFT}`,
    },
    {
        content: "Open the first conversation, the draft's save held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft it.")',
        run: (actions) => {
            holdDraftSave("o_ai_assistant_tour_leaving_save_held");
            actions.click();
        },
    },
    {
        content: "While the draft saves, the question fails",
        trigger: "body.o_ai_assistant_tour_leaving_save_held",
        run: () => releaseAsk(),
    },
    ...noticeSteps('The question for "Draft that." was not sent', SENT_QUESTION, {
        afterDialog: [{ content: "The draft saves", trigger: "body:not(:has(.modal))", run: () => releaseDraftSave() }],
    }),
    {
        content: "The app opens the first conversation, the question in the composer",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("Draft it.")',
    },
    {
        content: "The app opens the first conversation, the question in the composer",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${SENT_QUESTION}")`,
    },
    {
        content: "Send it, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "lost_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, start a new chat",
        trigger: "body.o_ai_assistant_tour_lost_ask_held",
    },
    {
        content: "While it is sent, start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "Once it shows, the connection is lost",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("New chat")',
        run: () => {
            catchConsoleError(isConnectionLostRejected, "o_ai_assistant_tour_lost_ask_logged");
            releaseAsk(true);
        },
    },
    ...saidNotSent('The question for "Draft it." may not have been sent', "New chat", { hasDialog: false }),
    {
        content: "Open the first conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft it.")',
        run: "click",
    },
    {
        content: "Send the question from it, the request held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("Draft it.")',
    },
    {
        content: "Send the question from it, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "deleted_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, delete that conversation",
        trigger: "body.o_ai_assistant_tour_deleted_ask_held",
    },
    {
        content: "While it is sent, delete that conversation",
        trigger: ".o_ai_assistant_app .o_ai_assistant_conversation.active .o_ai_assistant_delete",
        run: "click",
    },
    {
        content: "Confirm",
        trigger: '.modal-footer .btn-primary:contains("Delete")',
        run: "click",
    },
    {
        content: "Once the app is on a new chat, the question fails",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "Once the app is on a new chat, the question fails",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("New chat")',
        run: () => releaseAsk(),
    },
    ...saidNotSent('The question for "Draft it." was not sent', "New chat"),
    {
        content: "Open the other conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: "click",
    },
    {
        content: "Send the question from it, the request held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("Draft that.")',
    },
    {
        content: "Send the question from it, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "unlinked_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, delete that conversation",
        trigger: "body.o_ai_assistant_tour_unlinked_ask_held",
    },
    {
        content: "While it is sent, delete that conversation",
        trigger: ".o_ai_assistant_app .o_ai_assistant_conversation.active .o_ai_assistant_delete",
        run: "click",
    },
    {
        content: "Confirm, the deletion held",
        trigger: '.modal-footer .btn-primary:contains("Delete")',
        run: (actions) => {
            releaseUnlink = holdMethodCall("unlink", "unlink");
            actions.click();
        },
    },
    {
        content: "While it is deleted, the question fails",
        trigger: "body.o_ai_assistant_tour_unlink_held",
        run: () => releaseAsk(),
    },
    ...noticeSteps('The question for "Draft that." was not sent', SENT_QUESTION, {
        afterDialog: [
            {
                content: "The conversation is deleted",
                trigger: "body.o_ai_assistant_tour_unlink_held",
                run: () => releaseUnlink(),
            },
            {
                content: "The app is on a new chat, the question in the composer",
                trigger: 'body:not(:has(.modal)) .o_ai_assistant_app .o_ai_assistant_title:contains("New chat")',
            },
            {
                content: "The app is on a new chat, the question in the composer",
                trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${SENT_QUESTION}")`,
            },
        ],
    }),
    {
        content: "Send it from the new chat, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "edited_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, start another new chat",
        trigger: "body.o_ai_assistant_tour_edited_ask_held",
    },
    {
        content: "While it is sent, start another new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "Edit the composer there, and the question fails",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: (actions) => {
            actions.edit(NEXT_QUESTION);
            releaseAsk();
        },
    },
    ...noticeSteps("The question for a new chat was not sent", SENT_QUESTION, { isSticky: true }),
    {
        content: "Send the question the composer holds now, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "in_place_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, edit the composer, and the question fails",
        trigger: "body.o_ai_assistant_tour_in_place_ask_held",
    },
    {
        content: "While it is sent, edit the composer, and the question fails",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: (actions) => {
            actions.edit(SENT_QUESTION);
            releaseAsk();
        },
    },
    ...noticeSteps("The question for a new chat was not sent", NEXT_QUESTION, { isSticky: true }),
],
});

// Every question fails with ASK_REFUSAL.
registry.category("web_tour.tours").add("ai_assistant_mode_phone_back_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "phone_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, go back to the list",
        trigger: "body.o_ai_assistant_tour_phone_ask_held",
    },
    {
        content: "While it is sent, go back to the list",
        trigger: ".o_ai_assistant_app .o_ai_assistant_back",
        run: "click",
    },
    {
        content: "Once the list shows, the question fails",
        trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar.d-flex",
        run: () => releaseAsk(),
    },
    ...noticeSteps('The question for "Draft it." was not sent', SENT_QUESTION),
    {
        content: "Open the conversation again",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft it.")',
        run: "click",
    },
    {
        content: "Send the question again, the request held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseAsk = holdMethodCall("app_ask", "back_save_ask");
            actions.click();
        },
    },
    {
        content: "While it is sent, show the draft",
        trigger: "body.o_ai_assistant_tour_back_save_ask_held",
    },
    {
        content: "While it is sent, show the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .o_ai_assistant_show_draft",
        run: "click",
    },
    {
        content: "Type a name in it",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input`,
        run: `edit ${EDITED_DRAFT}`,
    },
    {
        content: "Go back to the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .btn:not(.o_ai_assistant_show_draft)",
        run: "click",
    },
    {
        content: "Go back to the list, the draft's save held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_back",
        run: (actions) => {
            holdDraftSave("o_ai_assistant_tour_back_save_held");
            actions.click();
        },
    },
    {
        content: "While the draft saves, the question fails",
        trigger: "body.o_ai_assistant_tour_back_save_held",
        run: () => releaseAsk(),
    },
    ...noticeSteps('The question for "Draft it." was not sent', SENT_QUESTION, {
        afterDialog: [{ content: "The draft saves", trigger: "body:not(:has(.modal))", run: () => releaseDraftSave() }],
    }),
    {
        content: "The list shows",
        trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar.d-flex",
    },
],
});

// The contact form of the test lists the contact's contacts in an editable list, CHILD_CONTACT among the draft's,
// and shows its color.
registry.category("web_tour.tours").add("ai_assistant_mode_typed_in_list_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Edit the draft's contact in its list",
        trigger: `${PANE} .o_field_x2many_list .o_data_row .o_data_cell[name=name]:contains("${CHILD_CONTACT}")`,
        run: "click",
    },
    {
        content: "Type its name, the cell not left, and a tool sets another draft",
        trigger: `${PANE} .o_data_row.o_selected_row .o_field_widget[name=name] .o_input`,
        run: () => {
            // Typed, not yet applied: an input event without the change event a blur or Enter would send.
            const input = document.querySelector(`${PANE} .o_data_row.o_selected_row .o_field_widget[name=name] .o_input`);
            input.value = RENAMED_CHILD;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form, with the typed name in the list, under the banner; Show it, the save held",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form, with the typed name in the list, under the banner; Show it, the save held",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting .o_ai_assistant_draft_show`,
        run: (actions) => {
            checkFormKept(DRAFT);
            const typedName = document.querySelector(`${PANE} .o_data_row .o_field_widget[name=name] .o_input`)?.value;
            if (typedName !== RENAMED_CHILD) {
                throw new Error(`The list of the form under the banner holds "${typedName}".`);
            }
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "Show saves the draft with the typed name",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => {
            if (draftWrites.length !== 1 || !draftWrites[0].includes(RENAMED_CHILD)) {
                throw new Error(`Show's save went as ${draftWrites.join(", ")}.`);
            }
            releaseDraftSave();
        },
    },
    {
        content: "Then it loads the draft the tool set",
        trigger: "body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner; type a color that is no number, and leave the field",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => {
            checkNoBanner();
            const input = document.querySelector(`${PANE} .o_field_widget[name=color] input`);
            input.value = "red";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
        },
    },
    {
        content: "The color is marked invalid; a tool sets the first draft again",
        trigger: `${PANE} .o_field_widget.o_field_invalid[name=color] input`,
        run: () => {
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_first_draft_set");
        },
    },
    {
        content: "The pane keeps the form, the color left invalid, under the banner",
        trigger: "body.o_ai_assistant_tour_first_draft_set",
    },
    {
        content: "The pane keeps the form, the color left invalid, under the banner",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => {
            checkFormKept(OTHER_DRAFT);
            const color = document.querySelector(`${PANE} .o_field_widget[name=color] input`).value;
            if (color !== "red") {
                throw new Error(`The color of the form under the banner is "${color}".`);
            }
        },
    },
    {
        content: "Discard the changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: "click",
    },
    {
        content: "Once discarded, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner; type a color that is no number, not applied, and a tool sets the other draft again",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: () => {
            checkNoBanner();
            const input = document.querySelector(`${PANE} .o_field_widget[name=color] input`);
            input.value = "blue";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_other_draft_set_again");
        },
    },
    {
        content: "The pane keeps the form, the typed color marked invalid, under the banner",
        trigger: `body.o_ai_assistant_tour_other_draft_set_again ${PANE} .o_field_widget.o_field_invalid[name=color]`,
    },
    {
        content: "The pane keeps the form, the typed color marked invalid, under the banner",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => {
            checkFormKept(DRAFT);
            const color = document.querySelector(`${PANE} .o_field_widget[name=color] input`).value;
            if (color !== "blue") {
                throw new Error(`The color of the form under the banner is "${color}".`);
            }
        },
    },
    {
        content: "Discard the changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: "click",
    },
    {
        content: "Once discarded, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// The contact form's email has an onchange.
registry.category("web_tour.tours").add("ai_assistant_mode_overlapping_checks_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Type the draft's email and apply it, the field focused, its onchange held",
        trigger: EMAIL_INPUT,
        run: () => {
            const input = document.querySelector(EMAIL_INPUT);
            input.focus();
            releaseOnchange = holdMethodCall("onchange", "onchange");
            input.value = TYPED_EMAIL;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
        },
    },
    {
        content: "While the onchange runs, a tool sets another draft",
        trigger: "body.o_ai_assistant_tour_onchange_held",
        run: () => {
            if (!document.activeElement.matches(EMAIL_INPUT)) {
                throw new Error("The draft's email lost the focus.");
            }
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane waits for the onchange, taking no input; a tool sets the draft again, and the app checks again",
        trigger: "body.o_ai_assistant_tour_draft_set .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set_again"),
    },
    {
        content: "Once the app has rendered it, the onchange answers",
        trigger: "body.o_ai_assistant_tour_draft_set_again",
        run: () => requestAnimationFrame(() => requestAnimationFrame(() => releaseOnchange())),
    },
    {
        content: "The pane keeps the form, with the email, under the banner, the focus back in the email",
        trigger: "body.o_ai_assistant_tour_onchange_answered",
    },
    {
        content: "The pane keeps the form, with the email, under the banner, the focus back in the email",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => {
            checkFormKept(DRAFT);
            const email = document.querySelector(EMAIL_INPUT).value;
            if (email !== TYPED_EMAIL) {
                throw new Error(`The email of the form under the banner is "${email}".`);
            }
            if (!document.activeElement.matches(EMAIL_INPUT)) {
                throw new Error(`The focus is on ${document.activeElement.outerHTML.slice(0, 80)}, not the email.`);
            }
            if (draftPane.focusedBeforeChecks !== null) {
                throw new Error("The pane holds the field focused before its checks once they are over.");
            }
        },
    },
    {
        content: "Discard the changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: "click",
    },
    {
        content: "Once discarded, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// The server's onchange refuses REFUSED_EMAIL.
registry.category("web_tour.tours").add("ai_assistant_mode_onchange_fails_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Type an email the onchange refuses, not applied, and a tool sets another draft",
        trigger: EMAIL_INPUT,
        run: () => {
            const input = document.querySelector(EMAIL_INPUT);
            input.focus();
            input.value = REFUSED_EMAIL;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "Odoo shows the onchange's refusal, in one dialog; close it",
        trigger: '.o_error_dialog:contains("This email is refused.")',
    },
    {
        content: "Odoo shows the onchange's refusal, in one dialog; close it",
        trigger: ".o-default-button",
        run: (actions) => {
            const dialogCount = document.querySelectorAll(".modal").length;
            if (dialogCount !== 1) {
                throw new Error(`The refused onchange shows ${dialogCount} dialogs.`);
            }
            actions.click();
        },
    },
    {
        content: "The pane keeps the form under the banner, and takes input; Show it",
        trigger: "body.o_ai_assistant_tour_draft_set:not(:has(.modal)) .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert])",
    },
    {
        content: "The pane keeps the form under the banner, and takes input; Show it",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: (actions) => {
            checkFormKept(DRAFT);
            actions.click();
        },
    },
    {
        content: "Show saves the form, then loads the draft the tool set",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner and no dialog",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "The pane shows it, with no banner and no dialog",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// The contact form of the test shows the contact's date.
registry.category("web_tour.tours").add("ai_assistant_mode_typed_date_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Type a date as a user does, not applied, and a tool sets another draft",
        trigger: DATE_INPUT,
        run: () => {
            // Typed through the browser's editing, as keys are: the field applies it once the focus leaves it.
            const input = document.querySelector(DATE_INPUT);
            input.focus();
            input.select();
            document.execCommand("insertText", false, formatDate(luxon.DateTime.fromISO(SAVED_DATE)));
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form, with the typed date, under the banner",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form, with the typed date, under the banner",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => {
            checkFormKept(DRAFT);
            const typedDate = shownDate();
            if (typedDate !== formatDate(luxon.DateTime.fromISO(SAVED_DATE))) {
                throw new Error(`The date of the form under the banner is "${typedDate}".`);
            }
        },
    },
    {
        content: "Discard the changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: "click",
    },
    {
        content: "Once discarded, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner; type a date in it as a user does, and a tool sets the first draft again",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => {
            checkNoBanner();
            // Typed through the browser's editing, as keys are: the field applies it once the focus leaves it.
            const input = document.querySelector(DATE_INPUT);
            input.focus();
            input.select();
            document.execCommand("insertText", false, formatDate(luxon.DateTime.fromISO(SAVED_DATE)));
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_first_draft_set");
        },
    },
    {
        content: "The pane keeps the form, with the typed date, under the banner; Show it",
        trigger: "body.o_ai_assistant_tour_first_draft_set .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert])",
    },
    {
        content: "The pane keeps the form, with the typed date, under the banner; Show it",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: (actions) => {
            checkFormKept(OTHER_DRAFT);
            const typedDate = shownDate();
            if (typedDate !== formatDate(luxon.DateTime.fromISO(SAVED_DATE))) {
                throw new Error(`The date of the form under the banner is "${typedDate}".`);
            }
            actions.click();
        },
    },
    {
        content: "Show saves the date, then loads the draft the tool set",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// A field's code fails as the pane applies what is typed in the draft's form.
registry.category("web_tour.tours").add("ai_assistant_mode_input_error_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "A tool sets another draft, the apply of the form's input failing with an Error",
        trigger: NAME_INPUT,
        run: () => {
            catchConsoleError(
                (args) => args.some((arg) => String(arg).includes("The input broke.")),
                "o_ai_assistant_tour_input_error_logged"
            );
            breakNextInputApply();
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "Odoo shows the error",
        trigger: "body.o_ai_assistant_tour_input_error_logged",
    },
    {
        content: "Odoo shows the error",
        trigger: ".o_error_dialog .o-default-button",
        run: "click",
    },
    {
        content: "The form holding no change, the pane loads the draft",
        trigger: "body.o_ai_assistant_tour_draft_set:not(:has(.modal))",
    },
    {
        content: "The form holding no change, the pane loads the draft",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// Two more conversations of the mode: "Draft that." on OTHER_DRAFT, "Draft the third." on THIRD_DRAFT.
registry.category("web_tour.tours").add("ai_assistant_mode_reload_while_loading_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Open another conversation, the load of its draft held",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
    },
    {
        content: "Open another conversation, the load of its draft held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft that.")',
        run: (actions) => {
            holdDraftLoad();
            actions.click();
        },
    },
    {
        content: "While it loads, the pane shows the draft before it; open a third conversation, its load held too",
        trigger: `body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert] .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
    },
    {
        content: "While it loads, the pane shows the draft before it; open a third conversation, its load held too",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft the third.")',
        run: (actions) => {
            holdDraftLoad();
            actions.click();
        },
    },
    {
        content: "While the third draft loads, the pane still shows the first one",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft the third.")',
    },
    {
        content: "While the third draft loads, the pane still shows the first one",
        trigger: `body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert] .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: () => releaseDraftLoad(),
    },
    {
        content: "Then it shows the third draft; open the first conversation again, its load held",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${THIRD_DRAFT}")`,
    },
    {
        content: "Then it shows the third draft; open the first conversation again, its load held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft it.")',
        run: (actions) => {
            holdDraftLoad();
            actions.click();
        },
    },
    {
        content: "While the first draft loads, go back to the third conversation",
        trigger: `body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert] .o_field_widget[name=name] .o_input:value("${THIRD_DRAFT}")`,
    },
    {
        content: "While the first draft loads, go back to the third conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Draft the third.")',
        run: "click",
    },
    {
        content: "The pane keeps the third draft on screen, and takes input",
        trigger: '.o_ai_assistant_conversation.active:contains("Draft the third.")',
    },
    {
        content: "The pane keeps the third draft on screen, and takes input",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${THIRD_DRAFT}")`,
    },
],
});

// The draft's form has a button the test adds to the contact's form, which opens a wizard on the draft; the wizard's
// Next opens a second one, whose form fails to render.
registry.category("web_tour.tours").add("ai_assistant_mode_wizard_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Press the form's button, which opens a wizard",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: "click",
    },
    {
        content: "While the wizard is open, a tool sets the draft again",
        trigger: ".modal .o_form_view",
    },
    {
        content: "While the wizard is open, a tool sets the draft again",
        trigger: ".modal .o_form_view .o_field_widget[name=name] .o_input",
        run: () => {
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "Behind the wizard, the pane keeps its form under the banner",
        trigger: "body.o_ai_assistant_tour_draft_set .modal .o_form_view",
    },
    {
        content: "Behind the wizard, the pane keeps its form under the banner",
        trigger: `body ${BANNER}`,
        run: () => checkFormKept(DRAFT),
    },
    {
        content: "Rename the draft in the wizard",
        trigger: ".modal .o_form_view .o_field_widget[name=name] .o_input",
        run: `edit ${WIZARD_DRAFT}`,
    },
    {
        content: "Apply the wizard, which saves the draft and closes",
        trigger: ".modal-footer button:contains(Apply)",
        run: "click",
    },
    {
        content: "Once the wizard is closed, the form reloads the record as the wizard left it, under the banner",
        trigger: `body:not(:has(.modal)) .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${WIZARD_DRAFT}")`,
    },
    {
        content: "Once the wizard is closed, the form reloads the record as the wizard left it, under the banner",
        trigger: BANNER,
        run: () => checkFormKept(WIZARD_DRAFT),
    },
    {
        content: "Show the draft the tool set",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: "click",
    },
    {
        content: "Show loads it",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner; press the form's button again",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${WIZARD_DRAFT}")`,
    },
    {
        content: "The pane shows it, with no banner; press the form's button again",
        trigger: DRAFT_BUTTON_SELECTOR,
        run: (actions) => {
            checkNoBanner();
            actions.click();
        },
    },
    {
        content: "In the wizard, go on to the next one, whose form fails to render",
        trigger: ".modal-footer button:contains(Next)",
        run: (actions) => {
            catchConsoleError(
                (args) => args.some((arg) => String(arg).includes(MISSING_TEMPLATE)),
                "o_ai_assistant_tour_owl_error_logged"
            );
            actions.click();
        },
    },
    {
        content: "Odoo shows the error",
        trigger: "body.o_ai_assistant_tour_owl_error_logged",
    },
    {
        content: "Odoo shows the error",
        trigger: ".o_error_dialog .o-default-button",
        run: () => {
            for (const button of document.querySelectorAll(".o_error_dialog .o-default-button")) {
                button.click();
            }
        },
    },
    {
        content: "The pane takes input: name the draft",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "The pane takes input: name the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input",
        run: `edit ${UNFROZEN_DRAFT}`,
    },
    {
        content: "Save it",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: (actions) => {
            markAnswered(['"model":"res.partner"', '"method":"web_save"'], "o_ai_assistant_tour_saved");
            actions.click();
        },
    },
    {
        content: "The draft is saved, and the pane takes input",
        trigger: "body.o_ai_assistant_tour_saved .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert])",
    },
],
});

// The draft's form has a statusbar the test adds to the contact's form.
registry.category("web_tour.tours").add("ai_assistant_mode_statusbar_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Name the draft",
        trigger: NAME_INPUT,
        run: `edit ${STATUS_DRAFT}`,
    },
    {
        content: "A tool sets the draft again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            holdDraftLoad();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "The pane keeps the form, with its name, under the banner",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The pane keeps the form, with its name, under the banner",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting",
        run: () => checkFormKept(STATUS_DRAFT),
    },
    {
        content: "Pick a type in the statusbar, which saves the draft, the save held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_draft .o_statusbar_status button[data-value="invoice"]',
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While the draft saves, with its name and type, it takes no input",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => {
            if (draftWrites.length !== 1 || !draftWrites[0].includes(STATUS_DRAFT) || !draftWrites[0].includes('"type":"invoice"')) {
                throw new Error(`The statusbar's save went as ${draftWrites.join(", ")}.`);
            }
            releaseDraftSave();
        },
    },
    {
        content: "Once saved, the draft the tool set loads, the pane taking no input meanwhile",
        trigger: "body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, as saved, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${STATUS_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_dialog_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Add a contact to the draft: its form opens in a dialog",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o-kanban-button-new",
        run: "click",
    },
    // A tour looks for a step's trigger inside the dialog while one is open.
    {
        content: "A tool sets another draft while the dialog is open",
        trigger: ".modal .o_form_view",
    },
    {
        content: "A tool sets another draft while the dialog is open",
        trigger: ".modal .o_form_view .o_field_widget[name=name] .o_input",
        run: () => {
            holdDraftLoad();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "Behind the dialog, the pane keeps its form under the banner",
        trigger: "body.o_ai_assistant_tour_draft_set .modal .o_form_view",
    },
    {
        content: "Behind the dialog, the pane keeps its form under the banner",
        trigger: `body ${BANNER}`,
        run: () => checkFormKept(DRAFT),
    },
    {
        content: "Name the contact",
        trigger: ".modal .o_form_view .o_field_widget[name=name] .o_input",
        run: `edit ${CHILD_CONTACT}`,
    },
    {
        content: "Save the contact into the draft, which closes the dialog",
        trigger: ".modal .o_form_button_save",
        run: "click",
    },
    {
        content: "The contact is in the form on screen, under the banner; Show the draft the tool set, the save held",
        trigger: `body:not(:has(.modal)) .o_ai_assistant_app .o_ai_assistant_draft .o_kanban_record:contains("${CHILD_CONTACT}")`,
    },
    {
        content: "The contact is in the form on screen, under the banner; Show the draft the tool set, the save held",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: (actions) => {
            checkFormKept(DRAFT);
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "Show saves the draft with its contact",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => {
            if (draftWrites.length !== 1 || !draftWrites[0].includes(CHILD_CONTACT)) {
                throw new Error(`Show's save went as ${draftWrites.join(", ")}.`);
            }
            releaseDraftSave();
        },
    },
    {
        content: "Then it loads the draft the tool set",
        trigger: "body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// The error dialog takes the RPC error of the save; no console error remains.
registry.category("web_tour.tours").add("ai_assistant_mode_draft_fails_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${KEPT_DRAFT}`,
    },
    {
        content: "A tool sets another draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set"),
    },
    {
        content: "Show it, its save throwing",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "Show it, its save throwing",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: (actions) => {
            breakNextDraftSave();
            actions.click();
        },
    },
    {
        content: "Close the error of the save",
        trigger: '.o_error_dialog:contains("The save broke.")',
    },
    {
        content: "Close the error of the save",
        trigger: ".o-default-button",
        run: "click",
    },
    {
        content: "The draft keeps its changes and the banner, and takes input",
        trigger: `body:not(:has(.modal)) ${BANNER}`,
    },
    {
        content: "The draft keeps its changes and the banner, and takes input",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${KEPT_DRAFT}")`,
    },
    {
        content: "A tool sets a draft whose form fails to load",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: () => setDraft(UNREADABLE_DRAFT, "o_ai_assistant_tour_unreadable_draft_set"),
    },
    {
        content: "Show it, which saves the form first",
        trigger: "body.o_ai_assistant_tour_unreadable_draft_set",
    },
    {
        content: "Show it, which saves the form first",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: "click",
    },
    {
        content: "The pane says the draft could not be opened, with the server's message, in place of the form",
        trigger: '.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error:contains("This draft cannot be read.")',
        run: () => {
            checkDraftNotOpened();
            checkNoBanner();
        },
    },
    {
        content: "Start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "The app leaves the draft for the new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_empty",
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_draft")) {
                throw new Error("A new chat shows the draft of another conversation.");
            }
        },
    },
],
});

// The contact form of the test shows, for the contact BROKEN_DRAFT alone, a field whose widget has no template.
registry.category("web_tour.tours").add("ai_assistant_mode_owl_error_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "A tool sets a draft whose form fails to render",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: () => {
            catchConsoleError(
                (args) => args.some((arg) => String(arg).includes(MISSING_TEMPLATE)),
                "o_ai_assistant_tour_owl_error_logged"
            );
            return setDraft(BROKEN_DRAFT, "o_ai_assistant_tour_broken_draft_set");
        },
    },
    {
        content: "Owl's error reaches the console and Odoo's error dialog; the pane says no more than that the draft could not be opened",
        trigger: "body.o_ai_assistant_tour_owl_error_logged .o_ai_assistant_app .o_ai_assistant_draft_error",
    },
    {
        content: "Owl's error reaches the console and Odoo's error dialog; the pane says no more than that the draft could not be opened",
        trigger: ".o_error_dialog .o-default-button",
        run: (actions) => {
            checkDraftNotOpenedNeutrally();
            actions.click();
        },
    },
    {
        content: "The pane takes input",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "The pane takes input",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error",
    },
],
});

// The server's read of the contact FAILING_DRAFT raises an error that is no refusal.
registry.category("web_tour.tours").add("ai_assistant_mode_draft_load_errors_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "A tool sets a draft whose read raises a server error",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: () => setDraft(FAILING_DRAFT, "o_ai_assistant_tour_failing_draft_set"),
    },
    {
        content: "The server error shows as Odoo shows it; the pane says no more than that the draft could not be opened",
        trigger: "body.o_ai_assistant_tour_failing_draft_set .o_ai_assistant_app .o_ai_assistant_draft_error",
    },
    {
        content: "The server error shows as Odoo shows it; the pane says no more than that the draft could not be opened",
        trigger: ".o_error_dialog .o-default-button",
        run: (actions) => {
            checkDraftNotOpenedNeutrally();
            actions.click();
        },
    },
    {
        content: "A tool sets a draft whose load loses the connection",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "A tool sets a draft whose load loses the connection",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error",
        run: () => {
            loseConnectionOnNextDraftLoad();
            // Odoo's handler of a lost connection lets the error service log it.
            catchConsoleError(isConnectionLostRejected, "o_ai_assistant_tour_lost_connection_logged");
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_lost_draft_set");
        },
    },
    {
        content: "Odoo says the connection is lost; the pane says no more than that the draft could not be opened",
        trigger: "body.o_ai_assistant_tour_lost_connection_logged.o_ai_assistant_tour_lost_draft_set .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error",
    },
    {
        content: "Odoo says the connection is lost; the pane says no more than that the draft could not be opened",
        trigger: 'body .o_notification:contains("Connection lost")',
        run: () => checkDraftNotOpenedNeutrally(),
    },
],
});

// The conversation's draft as stored is a contact the server refuses to read.
registry.category("web_tour.tours").add("ai_assistant_mode_unopened_draft_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "The pane says the draft could not be opened, with the server's message, in place of the form",
        trigger: '.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error:contains("This draft cannot be read.")',
        run: () => {
            checkDraftNotOpened();
            markAnswered(['"method":"app_conversations"'], "o_ai_assistant_tour_lists_read");
            answerAnotherConversation();
        },
    },
    {
        content: "The app reads its lists again, the same draft in them, which it loads no second time",
        trigger: "body.o_ai_assistant_tour_lists_read .o_ai_assistant_app .o_ai_assistant_draft_error",
        run: () => setTimeout(() => document.body.classList.add("o_ai_assistant_tour_lists_shown"), 500),
    },
    {
        content: "A tool sets the same draft again, which loads it again",
        trigger: "body.o_ai_assistant_tour_lists_shown .o_ai_assistant_app .o_ai_assistant_draft_error",
        run: () => {
            markAnswered(['"model":"res.partner"', '"method":"web_read"'], "o_ai_assistant_tour_read_again");
            return setDraft(UNREADABLE_DRAFT, "o_ai_assistant_tour_unreadable_draft_set");
        },
    },
    {
        content: "The pane says so again",
        trigger: "body.o_ai_assistant_tour_read_again .o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error",
        run: () => checkDraftNotOpened(),
    },
    {
        content: "A tool sets a draft that loads",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_error",
        run: () => setDraft(OTHER_DRAFT, "o_ai_assistant_tour_other_draft_set"),
    },
    {
        content: "The pane shows its form, which takes input",
        trigger: "body.o_ai_assistant_tour_other_draft_set",
    },
    {
        content: "The pane shows its form, which takes input",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_draft_error")) {
                throw new Error("The pane says a draft it shows could not be opened.");
            }
        },
    },
    {
        content: "The draft is deleted, then a tool sets it again, which loads it again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: async () => {
            const { orm } = odoo.__WOWL_DEBUG__.root.env.services;
            const [draftId] = await orm.search("res.partner", [["name", "=", OTHER_DRAFT]]);
            await orm.unlink("res.partner", [draftId]);
            return setDraftId(draftId, OTHER_DRAFT, "o_ai_assistant_tour_deleted_draft_set");
        },
    },
    {
        content: "The pane says the draft could not be opened, with no error",
        trigger: "body.o_ai_assistant_tour_deleted_draft_set",
    },
    {
        content: "The pane says the draft could not be opened, with no error",
        trigger: '.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error:contains("It may have been deleted")',
        run: () => checkDraftNotOpened(),
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_retry_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry",
    },
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: "clear",
    },
    {
        content: "Retry the question, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
        run: "click",
    },
    {
        content: "The question is not asked again, the draft's name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
    },
    {
        content: "The question is not asked again, the draft's name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget.o_field_invalid[name=name] .o_input",
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
                throw new Error("A question was asked again while its draft could not be saved.");
            }
        },
    },
    {
        content: "Name the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: `edit ${RETRIED_DRAFT}`,
    },
    {
        content: "Retry the question, which saves the draft first",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
        run: "click",
    },
    {
        content: "The question is asked again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_intro_phone_tour", {
    steps: () => [
    {
        content: "A phone opens on the list: start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar",
    },
    {
        content: "A phone opens on the list: start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "The new chat introduces the mode, with no sideways scroll",
        trigger: '.o_ai_assistant_app .o_ai_assistant_intro .o_ai_assistant_intro_label:contains("Test drafting")',
        run: checkIntro,
    },
    ...goToTheHint,
    ...pickAnExample,
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_draft_phone_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "A phone shows the chat, with a toggle to the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_thread .o_ai_assistant_answer_body",
    },
    {
        content: "A phone shows the chat, with a toggle to the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .o_ai_assistant_show_draft",
        run: (actions) => {
            if (isShown(".o_ai_assistant_draft")) {
                throw new Error("A phone shows the draft beside the chat.");
            }
            checkNoSidewaysScroll();
            actions.click();
        },
    },
    {
        content: "The draft takes the screen in place of the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_view .o_field_widget[name=name] .o_input",
        run: () => {
            if (isShown(".o_ai_assistant_thread")) {
                throw new Error("A phone shows the chat beside the draft.");
            }
            checkNoSidewaysScroll();
        },
    },
    {
        content: "The draft's form keeps its breadcrumbs, the navbar the app's",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_breadcrumb .o_last_breadcrumb_item:contains("${DRAFT}")`,
        run: () => {
            if (document.querySelector(".o_navbar_breadcrumbs").textContent.includes(DRAFT)) {
                throw new Error("The navbar shows the draft's breadcrumbs.");
            }
        },
    },
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input",
        run: "clear",
    },
    {
        content: "Go back to the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .btn:not(.o_ai_assistant_show_draft)",
        run: "click",
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it, which cannot save the draft",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: "click",
    },
    {
        content: "The draft takes the screen, its name to correct",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] .o_input",
        run: () => checkDraftTakesTheScreen("when a question is sent"),
    },
    {
        content: "Go back to the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .btn:not(.o_ai_assistant_show_draft)",
        run: "click",
    },
    {
        content: "Start a new chat, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_thread .o_ai_assistant_question_input",
    },
    {
        content: "Start a new chat, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "The draft takes the screen again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] .o_input",
        run: () => checkDraftTakesTheScreen("when a new chat starts"),
    },
    {
        content: "Go back to the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .btn:not(.o_ai_assistant_show_draft)",
        run: "click",
    },
    {
        content: "Go back to the list, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_thread .o_ai_assistant_question_input",
    },
    {
        content: "Go back to the list, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_back",
        run: "click",
    },
    {
        content: "The draft takes the screen again, in place of the list",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] .o_input",
        run: () => checkDraftTakesTheScreen("when the app goes back to the list"),
    },
    {
        content: "Go back to the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .btn:not(.o_ai_assistant_show_draft)",
        run: "click",
    },
    {
        content: "Leave the app through the web client, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_thread .o_ai_assistant_question_input",
        run: () => {
            odoo.__WOWL_DEBUG__.root.env.services.action.doAction({
                type: "ir.actions.act_window",
                res_model: "res.partner",
                views: [[false, "list"]],
            });
        },
    },
    {
        content: "The draft takes the screen again, in place of the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] .o_input",
        run: () => checkDraftTakesTheScreen("when the app is left"),
    },
    {
        content: "Discard the draft's changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: "click",
    },
    {
        content: "The draft shows as stored; edit it",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input:value("${DRAFT}")`,
        run: `edit ${EDITED_DRAFT}`,
    },
    {
        content: "A tool sets another draft over the changes",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] .o_input:value("${EDITED_DRAFT}")`,
        run: () => setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set"),
    },
    {
        content: "The banner shows above the form, within the screen; Show the draft",
        trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The banner shows above the form, within the screen; Show the draft",
        trigger: `${BANNER} .o_ai_assistant_draft_show`,
        run: (actions) => {
            checkNoSidewaysScroll();
            const { right } = document.querySelector(`${BANNER} .o_ai_assistant_draft_show`).getBoundingClientRect();
            if (right > window.innerWidth) {
                throw new Error("The banner's Show is past the right edge of the screen.");
            }
            checkFormKept(EDITED_DRAFT);
            actions.click();
        },
    },
    {
        content: "Show saves the changes and shows the draft the tool set, with no banner",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] .o_input:value("${OTHER_DRAFT}")`,
        run: () => checkNoBanner(),
    },
],
});

// Every question fails with ASK_REFUSAL.
registry.category("web_tour.tours").add("ai_assistant_mode_gone_while_reading_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Send it",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: "click",
    },
    {
        content: "It fails where it was asked: Odoo says so, the app no more; close it",
        trigger: `.o_error_dialog:contains("${ASK_REFUSAL}")`,
    },
    {
        content: "It fails where it was asked: Odoo says so, the app no more; close it",
        trigger: ".o-default-button",
        run: (actions) => {
            if (document.querySelector(".o_notification")) {
                throw new Error("A question that failed where it was asked is said not sent.");
            }
            actions.click();
        },
    },
    {
        content: "Attach a file to the question still in the composer",
        trigger: "body:not(:has(.modal))",
    },
    {
        content: "Attach a file to the question still in the composer",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => attachFile("parts.csv"),
    },
    {
        content: "Send it again, the file's read held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_file:contains("parts.csv")',
    },
    {
        content: "Send it again, the file's read held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseFileRead = holdFileRead();
            actions.click();
        },
    },
    {
        content: "While the file is read, leave the app",
        trigger: "body.o_ai_assistant_tour_read_held",
        run: () => odoo.__WOWL_DEBUG__.root.env.services.action.doAction("base.action_partner_form"),
    },
    {
        content: "Once the app is gone, with nothing said yet, the file is read",
        trigger: "body:not(:has(.o_ai_assistant_app)) .o_action_manager .o_view_controller",
        run: () => {
            if (document.querySelector(".o_notification")) {
                throw new Error("The question is said not sent before its fate is known: it would be said twice.");
            }
            releaseFileRead();
        },
    },
    {
        content: "The file is read",
        trigger: "body.o_ai_assistant_tour_read_done",
    },
    ...noticeSteps('The question for "Draft it." was not sent', SENT_QUESTION, { hasDialog: false, isSticky: true }),
],
});

registry.category("web_tour.tours").add("ai_assistant_mode_gone_while_reading_fails_tour", {
    steps: () => [
    ...openedInTheMode,
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: typeQuestion(SENT_QUESTION),
    },
    {
        content: "Attach a file to it",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => attachFile("parts.csv"),
    },
    {
        content: "Send it, the file's read held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_file:contains("parts.csv")',
    },
    {
        content: "Send it, the file's read held",
        trigger: "body.o_ai_assistant_tour_send_ready .o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            releaseFileRead = holdFileRead();
            actions.click();
        },
    },
    {
        content: "While the file is read, write something else in the composer",
        trigger: "body.o_ai_assistant_tour_read_held",
    },
    {
        content: "While the file is read, write something else in the composer",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `edit ${NEXT_QUESTION}`,
    },
    {
        content: "Leave the app",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:value("${NEXT_QUESTION}")`,
        run: () => odoo.__WOWL_DEBUG__.root.env.services.action.doAction("base.action_partner_form"),
    },
    {
        content: "Once the app is gone, with nothing said yet, the file cannot be read",
        trigger: "body:not(:has(.o_ai_assistant_app)) .o_action_manager .o_view_controller",
        run: () => {
            if (document.querySelector(".o_notification")) {
                throw new Error("The question is said not sent before its fate is known.");
            }
            // Odoo 16 takes a rejection with no Error for control flow: no dialog, nothing logged.
            releaseFileRead(true);
        },
    },
    ...noticeSteps('The question for "Draft it." was not sent', SENT_QUESTION, { hasDialog: false, isSticky: true }),
],
});
