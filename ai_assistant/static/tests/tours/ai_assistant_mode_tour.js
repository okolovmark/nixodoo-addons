/** @odoo-module */

import { RPCError } from "@web/core/network/rpc_service";
import { patch, unpatch } from "@web/core/utils/patch";
import { FormController } from "@web/views/form/form_controller";
import tour from "web_tour.tour";

function isShown(selector) {
    const element = document.querySelector(selector);
    return Boolean(element && element.offsetParent);
}

function checkNoSidewaysScroll() {
    if (document.documentElement.scrollWidth > window.innerWidth) {
        throw new Error("The page scrolls sideways.");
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
const TYPED_DRAFT = "AI Assistant Draft Typed";
const RELOADED_DRAFT = "AI Assistant Draft Reloaded";
const FIXED_DRAFT = "AI Assistant Draft Fixed";
const PRESSED_DRAFT = "AI Assistant Draft Pressed";
const DRAFT_BUTTON = "action_ai_assistant_tour_button";

const xhrSend = XMLHttpRequest.prototype.send;
let releaseDraftLoad = null;
let releaseDraftSave = null;
const draftWrites = [];
let isAskedWhileSaving = false;

/** Tell the app, as a tool would, that the conversation's draft is the contact `name`; mark the body `marker`.
 * Read by search alone: a contact that cannot be read can be the draft. */
async function setDraft(name, marker) {
    const { orm, bus_service: bus } = odoo.__WOWL_DEBUG__.root.env.services;
    const [[conversation], [draftId]] = await Promise.all([
        orm.searchRead("ai.conversation", [["assistant_mode", "=", "test_drafting"]], ["id"]),
        orm.search("res.partner", [["name", "=", name]]),
    ]);
    bus.trigger("notification", [
        {
            type: "ai_assistant/app_draft",
            payload: {
                conversation_id: conversation.id,
                draft: { model: "res.partner", id: draftId, name },
            },
        },
    ]);
    document.body.classList.add(marker);
}

/** Make the next save of a form throw, as one whose request fails outside the form's own save dialog. */
function breakNextDraftSave() {
    patch(FormController.prototype, "ai_assistant.mode_tour_broken_save", {
        async beforeLeave() {
            unpatch(FormController.prototype, "ai_assistant.mode_tour_broken_save");
            const error = new RPCError("The save broke.");
            error.exceptionName = "odoo.exceptions.UserError";
            error.data = { name: error.exceptionName, message: "The save broke.", arguments: ["The save broke."] };
            throw error;
        },
    });
}

/** Hold the next read of a contact by a form set up from now on until releaseDraftLoad(); mark the body once it
 * waits. */
function holdDraftLoad() {
    const { services } = odoo.__WOWL_DEBUG__.root.env;
    const rpc = services.rpc;
    const released = new Promise((resolve) => (releaseDraftLoad = resolve));
    // A form's model takes the rpc service as it is when the form is set up.
    services.rpc = function (route, params, ...args) {
        if (params && params.model === "res.partner" && params.method === "read" && services.rpc !== rpc) {
            services.rpc = rpc;
            document.body.classList.add("o_ai_assistant_tour_load_held");
            return released.then(() => rpc.call(this, route, params, ...args));
        }
        return rpc.call(this, route, params, ...args);
    };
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
        if (request.includes('"model":"res.partner"') && request.includes('"method":"write"')) {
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

/** Attach the file `name` to the question in the composer. */
function attachFile(name) {
    const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_file_input");
    const transfer = new DataTransfer();
    transfer.items.add(new File(["part,quantity\n"], name, { type: "text/csv" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change"));
}

const openedInTheMode = [
    {
        content: "The app opens in the mode, under its label",
        trigger: '.o_ai_assistant_app > .o_control_panel .breadcrumb:contains("Test drafting")',
        run: () => {},
    },
    {
        content: "The conversation of the mode is open",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("Draft it.")',
        run: () => {},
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
        run: () => {},
    },
];

tour.register("ai_assistant_mode_draft_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "The draft's form shows beside the thread",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_view .o_field_widget[name=name] input",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_thread .o_ai_assistant_answer_body",
        run: () => {
            if (isShown(".o_ai_assistant_draft_toggle")) {
                throw new Error("A desktop shows the chat or draft toggle.");
            }
            const chatter = document.querySelector(".o_ai_assistant_draft .o_FormRenderer_chatterContainer");
            if (!chatter || chatter.offsetParent) {
                throw new Error("The draft's form shows its chatter in the pane.");
            }
            checkNoSidewaysScroll();
        },
    },
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: "remove_text",
    },
    {
        content: "A tool sets another draft while the form cannot be saved",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set"),
    },
    {
        content: "Start a new chat, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        extra_trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "The app stays on the draft, which takes input, its name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget.o_field_invalid[name=name] input",
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_empty")) {
                throw new Error("A draft that could not be saved was left for a new chat.");
            }
        },
    },
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${EDITED_DRAFT}`,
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
        content: "Once saved, the pane shows the draft the tool set",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input:propValue("${OTHER_DRAFT}")`,
        run: () => {},
    },
    {
        content: "Empty the name of that draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: "remove_text",
    },
    {
        content: "A tool sets the first draft again while the form cannot be saved",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
        run: () => setDraft(EDITED_DRAFT, "o_ai_assistant_tour_first_draft_set"),
    },
    {
        content: "The form keeps its changes and takes input, its name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget.o_field_invalid[name=name] input",
        extra_trigger: "body.o_ai_assistant_tour_first_draft_set",
        run: () => {},
    },
    {
        content: "Discard the changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
    },
    {
        content: "Once discarded, the pane shows the draft the tool set, as stored",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input:propValue("${EDITED_DRAFT}")`,
        run: () => {},
    },
    {
        content: "A tool sets the other draft again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: () => setDraft(OTHER_DRAFT, "o_ai_assistant_tour_other_draft_set"),
    },
    {
        content: "The pane shows the other draft, its emptied name discarded",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input:propValue("${OTHER_DRAFT}")`,
        extra_trigger: "body.o_ai_assistant_tour_other_draft_set",
        run: () => {},
    },
    {
        content: "Edit that draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${OTHER_DRAFT} Edited`,
    },
    {
        content: "Start a new chat, which saves the draft first",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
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
]);

tour.register("ai_assistant_mode_send_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Type in the draft's name, the field focused, and a tool sets the draft again, the load held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: () => {
            // Typed, not yet applied: an input event without the change event a blur or Enter would send.
            const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input");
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
        content: "While the reloaded form loads, the form on screen takes no input",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form[inert] .o_field_widget[name=name] input",
        extra_trigger: "body.o_ai_assistant_tour_load_held",
        run: () => {
            if (document.activeElement.closest(".o_ai_assistant_draft_form")) {
                throw new Error("The draft that reloads keeps the focus.");
            }
            releaseDraftLoad();
        },
    },
    {
        content: "Once loaded, the form takes input again, as saved",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${HELD_DRAFT}")`,
        run: () => {},
    },
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: "remove_text",
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `text ${SENT_QUESTION}`,
    },
    {
        content: "Send it, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
    },
    {
        content: "The question stays in the composer, unsent, the draft's name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] input",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: () => {
            const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input");
            if (input.value !== SENT_QUESTION || document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
                throw new Error("A question was sent while its draft could not be saved.");
            }
        },
    },
    {
        content: "Name the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${SENT_DRAFT}`,
    },
    {
        content: "Send the question, which saves the draft first",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
    },
    {
        content: "The question is sent",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question:contains("${SENT_QUESTION}")`,
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
        run: () => {},
    },
]);

tour.register("ai_assistant_mode_send_while_saving_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Attach a file to a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => attachFile("parts.csv"),
    },
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_file",
        run: `text ${SAVING_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `text ${SENT_QUESTION}`,
    },
    {
        content: "Send it, which saves the draft first, the save held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While it is sent, its file cannot be removed; write the next question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        extra_trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_file_remove[disabled]",
        run: `text ${NEXT_QUESTION}`,
    },
    {
        content: "The draft is saved",
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:propValue("${NEXT_QUESTION}")`,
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
]);

// The app renders nothing while the draft saves for a reload, the thread included: the requests tell.
tour.register("ai_assistant_mode_send_while_reloading_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Give the draft a name the server refuses",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${TAKEN_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `text ${SENT_QUESTION}`,
    },
    {
        content: "A tool sets the draft again, which saves the form, the save held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            holdDraftSave();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "Send the question while the draft saves",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        extra_trigger: "body.o_ai_assistant_tour_save_held",
    },
    {
        content: "The save goes on",
        trigger: "body.o_ai_assistant_tour_save_held",
        run: () => releaseDraftSave(),
    },
    {
        content: "The server refuses it: stay on the draft",
        trigger: '.o_form_error_dialog .btn:contains("Stay here")',
    },
    {
        content: "The draft keeps its changes and takes input, the question unsent, the draft saved once",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${TAKEN_DRAFT}")`,
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: () => {
            const composer = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input").value;
            const faults = [];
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
                throw new Error(`A question sent while the draft saved for a reload: ${faults.join(", ")}.`);
            }
        },
    },
    {
        content: "Discard the draft's changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
    },
    {
        content: "The draft shows as stored",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${DRAFT}")`,
        run: () => {},
    },
]);

tour.register("ai_assistant_mode_file_while_reloading_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Attach a file to a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => attachFile("parts.csv"),
    },
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_file",
        run: `text ${RELOADED_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `text ${SENT_QUESTION}`,
    },
    {
        content: "A tool sets the draft again, which saves the form, the save held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            holdDraftSave();
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "Send the question while the draft saves",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        extra_trigger: "body.o_ai_assistant_tour_save_held",
    },
    {
        content: "Remove its file, which the app has not rendered as sent yet",
        trigger: ".o_ai_assistant_app .o_ai_assistant_file_remove:not([disabled])",
    },
    {
        content: "The save goes on",
        trigger: "body.o_ai_assistant_tour_save_held",
        run: () => releaseDraftSave(),
    },
    {
        content: "The question stays in the composer, unsent, its file gone",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${RELOADED_DRAFT}")`,
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: () => {
            const composer = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input").value;
            const faults = [];
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
                faults.push("the question was sent");
            }
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_file")) {
                faults.push("the composer shows a file");
            }
            if (composer !== SENT_QUESTION) {
                faults.push(`the composer holds "${composer}"`);
            }
            if (faults.length) {
                throw new Error(`A file removed while the draft saved for a reload: ${faults.join(", ")}.`);
            }
        },
    },
    {
        content: "Edit the draft again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${TYPED_DRAFT}`,
    },
    {
        content: "A tool sets the draft again, the save held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            holdDraftSave("o_ai_assistant_tour_save_held_again");
            return setDraft(DRAFT, "o_ai_assistant_tour_draft_set_again");
        },
    },
    {
        content: "Send the question, with no file, while the draft saves",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        extra_trigger: "body.o_ai_assistant_tour_save_held_again",
    },
    {
        content: "Attach a file for the next question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => attachFile("next.csv"),
    },
    {
        content: "The save goes on",
        trigger: "body.o_ai_assistant_tour_save_held_again",
        run: () => releaseDraftSave(),
    },
    {
        content: "The question is sent without a file, and the file attached since stays in the composer",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
        run: () => {
            const questions = [...document.querySelectorAll(".o_ai_assistant_app .o_ai_assistant_question")];
            const faults = [];
            if (questions[questions.length - 1].querySelector(".o_ai_assistant_question_file")) {
                faults.push("the question went with a file");
            }
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_file")?.textContent.trim() !== "next.csv") {
                faults.push("the composer lost the file attached since");
            }
            if (faults.length) {
                throw new Error(`A file attached while the draft saved for a reload: ${faults.join(", ")}.`);
            }
        },
    },
]);

tour.register("ai_assistant_mode_reload_while_sending_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${SAVING_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `text ${SENT_QUESTION}`,
    },
    {
        content: "Send it, which saves the draft first, the save held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            holdDraftSave();
            actions.click();
        },
    },
    {
        content: "While the draft saves, it takes no input; a tool sets the draft again, whose reload takes that save",
        trigger: "body.o_ai_assistant_tour_save_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => setDraft(DRAFT, "o_ai_assistant_tour_draft_set"),
    },
    {
        content: "The save goes on",
        trigger: "body.o_ai_assistant_tour_draft_set .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftSave(),
    },
    {
        content: "The question is sent, and the draft reloads as saved, saved once",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${SAVING_DRAFT}")`,
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
        run: () => {
            if (draftWrites.length !== 1) {
                throw new Error(`The draft was saved ${draftWrites.length} times, not once.`);
            }
        },
    },
]);

// The conversation's draft as stored stays the same contact: the app's lists, reloaded once a question is sent,
// would bring it back.
tour.register("ai_assistant_mode_kept_draft_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Give the draft a name the server refuses",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${TAKEN_DRAFT}`,
    },
    {
        content: "A tool sets the draft again, which saves the form",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => setDraft(DRAFT, "o_ai_assistant_tour_draft_set"),
    },
    {
        content: "The server refuses it: stay on the draft",
        trigger: '.o_form_error_dialog .btn:contains("Stay here")',
        extra_trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "Name the draft",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${TAKEN_DRAFT}")`,
        run: `text ${FIXED_DRAFT}`,
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `text ${SENT_QUESTION}`,
    },
    {
        content: "Send it, which saves the draft first, the save and the next load held",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        run: (actions) => {
            holdDraftSave();
            holdDraftLoad();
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
        content: "Once saved, the draft the tool set loads",
        trigger: "body.o_ai_assistant_tour_load_held",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, as saved, and the question is sent",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${FIXED_DRAFT}")`,
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
        run: () => {},
    },
]);

// The draft's form has a button the test adds to the contact's form.
tour.register("ai_assistant_mode_button_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Give the draft a name the server refuses",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${TAKEN_DRAFT}`,
    },
    {
        content: "A tool sets the draft again, which saves the form",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => setDraft(DRAFT, "o_ai_assistant_tour_draft_set"),
    },
    {
        content: "The server refuses it: stay on the draft",
        trigger: '.o_form_error_dialog .btn:contains("Stay here")',
        extra_trigger: "body.o_ai_assistant_tour_draft_set",
    },
    {
        content: "Name the draft",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${TAKEN_DRAFT}")`,
        run: `text ${PRESSED_DRAFT}`,
    },
    {
        content: "Press the form's button, which saves the draft first, the save and the next load held",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_form_statusbar button[name=${DRAFT_BUTTON}]`,
        run: (actions) => {
            holdDraftSave();
            holdDraftLoad();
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
        content: "Once saved, the draft the tool set loads, the pane taking no input meanwhile",
        trigger: "body.o_ai_assistant_tour_load_held .o_ai_assistant_app .o_ai_assistant_draft_form[inert]",
        run: () => releaseDraftLoad(),
    },
    {
        content: "The pane shows it, as saved",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${PRESSED_DRAFT}")`,
        run: () => {},
    },
]);

// The error dialogs take both RPC errors; no console error remains.
tour.register("ai_assistant_mode_draft_fails_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Edit the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${KEPT_DRAFT}`,
    },
    {
        content: "A tool sets another draft, whose reload's save throws",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
        run: () => {
            breakNextDraftSave();
            return setDraft(OTHER_DRAFT, "o_ai_assistant_tour_draft_set");
        },
    },
    {
        content: "Close the error of the save",
        trigger: ".o-default-button",
        extra_trigger: 'body.o_ai_assistant_tour_draft_set .o_dialog_warning:contains("The save broke.")',
    },
    {
        content: "The draft takes input, with its changes",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${KEPT_DRAFT}")`,
        extra_trigger: "body:not(:has(.modal))",
        run: () => {},
    },
    {
        content: "A tool sets a draft whose form fails to load, which saves the form first",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: () => setDraft(UNREADABLE_DRAFT, "o_ai_assistant_tour_unreadable_draft_set"),
    },
    {
        content: "Close the error of the load",
        trigger: ".o-default-button",
        extra_trigger: 'body.o_ai_assistant_tour_unreadable_draft_set .o_dialog_warning:contains("This draft cannot be read.")',
    },
    {
        content: "The pane takes input, the draft it showed still on screen",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:propValue("${KEPT_DRAFT}")`,
        extra_trigger: "body:not(:has(.modal))",
        run: () => {},
    },
    {
        content: "Start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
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
]);

tour.register("ai_assistant_mode_retry_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_retry",
        run: "remove_text",
    },
    {
        content: "Retry the question, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
    },
    {
        content: "The question is not asked again, the draft's name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_form:not([inert]) .o_field_widget.o_field_invalid[name=name] input",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
        run: () => {
            if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
                throw new Error("A question was asked again while its draft could not be saved.");
            }
        },
    },
    {
        content: "Name the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: `text ${RETRIED_DRAFT}`,
    },
    {
        content: "Retry the question, which saves the draft first",
        trigger: ".o_ai_assistant_app .o_ai_assistant_retry:not([disabled])",
    },
    {
        content: "The question is asked again",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
        run: () => {},
    },
]);

tour.register("ai_assistant_mode_draft_phone_tour", { test: true }, [
    ...openedInTheMode,
    {
        content: "A phone shows the chat, with a toggle to the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .o_ai_assistant_show_draft",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_thread .o_ai_assistant_answer_body",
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
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_view .o_field_widget[name=name] input",
        run: () => {
            if (isShown(".o_ai_assistant_thread")) {
                throw new Error("A phone shows the chat beside the draft.");
            }
            checkNoSidewaysScroll();
        },
    },
    {
        content: "Empty the draft's name, which it requires",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input",
        run: "remove_text",
    },
    {
        content: "Go back to the chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft_toggle .btn:not(.o_ai_assistant_show_draft)",
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: `text ${SENT_QUESTION}`,
    },
    {
        content: "Send it, which cannot save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
    },
    {
        content: "The draft takes the screen, its name to correct",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] input",
        run: () => {
            if (!isShown(".o_ai_assistant_draft") || isShown(".o_ai_assistant_thread")) {
                throw new Error("A draft that cannot be saved when a question is sent stays behind the chat.");
            }
        },
    },
    {
        content: "Discard the draft's changes",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_cancel",
    },
    {
        content: "The draft shows as stored",
        trigger: `.o_ai_assistant_app .o_ai_assistant_draft .o_field_widget[name=name] input:propValue("${DRAFT}")`,
        run: () => {},
    },
]);
