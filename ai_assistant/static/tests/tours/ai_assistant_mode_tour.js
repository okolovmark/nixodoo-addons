import { BusPlugin } from "@bus/services/bus_plugin";
import { registry } from "@web/core/registry";

const tours = registry.category("web_tour.tours");
const APP = ".o_ai_assistant_app";
// The name's editor, an input or a textarea by the modules installed; hoot-dom splits `:is(input, textarea)`.
const DRAFT_NAME = `${APP} .o_ai_assistant_draft .o_field_widget[name=name] .o_input`;

// Kept in step with test_ai_assistant_mode_tour.py.
const EDITED_DRAFT = "AI Assistant Draft Edited";
const OTHER_DRAFT = "AI Assistant Draft Beta";
const UNSENT_QUESTION = "Draft the parts.";

let draftNotificationId = 0;

function isShown(selector) {
    const element = document.querySelector(selector);
    return Boolean(element && element.offsetParent);
}

function checkNoSidewaysScroll() {
    if (document.documentElement.scrollWidth > window.innerWidth) {
        throw new Error(
            `The page scrolls sideways: ${document.documentElement.scrollWidth}px wide on a ${window.innerWidth}px screen.`
        );
    }
}

/** Tell the app, as a mode's tool would over the bus, that the conversation's draft is the contact `name`. */
async function setDraft(name) {
    const { root } = odoo.__WOWL_DEBUG__;
    const { orm } = root.env.services;
    const [[conversation], [draft]] = await Promise.all([
        orm.searchRead("ai.conversation", [["assistant_mode", "=", "test_drafting"]], ["id"]),
        orm.searchRead("res.partner", [["name", "=", name]], ["display_name"]),
    ]);
    draftNotificationId += 1;
    root.__owl__.pluginManager.getPlugin(BusPlugin).handleMessage({
        data: {
            type: "BUS:NOTIFICATION",
            data: [
                {
                    id: draftNotificationId,
                    message: {
                        type: "ai_assistant/app_draft",
                        payload: {
                            conversation_id: conversation.id,
                            draft: { model: "res.partner", id: draft.id, name: draft.display_name },
                        },
                    },
                },
            ],
        },
    });
}

const openedInTheMode = [
    {
        content: "The app opens in the mode, under its label",
        // On a phone the breadcrumb is in the navbar, outside the app.
        trigger: '.o_last_breadcrumb_item:contains("Test drafting")',
    },
    {
        content: "The conversation of the mode is open, its answer shown",
        trigger: `${APP}:has(.o_ai_assistant_answer_body) .o_ai_assistant_title:contains("Draft it.")`,
    },
    {
        content: "The composer takes a file and names the mode, and the mode has no My reports",
        trigger: `${APP} .o_ai_assistant_question_input[placeholder="Ask Test drafting"]`,
        run() {
            if (!document.querySelector(`${APP} .o_ai_assistant_attach`)) {
                throw new Error("The composer of a mode that reads files takes none.");
            }
            if (document.querySelector(`${APP} .o_ai_assistant_reports`)) {
                throw new Error("A mode without the report tools lists My reports.");
            }
        },
    },
];

tours.add("ai_assistant_mode_draft_tour", {
    steps: () => [
        ...openedInTheMode,
        {
            content: "The draft's form shows beside the thread, without its chatter",
            trigger: `${APP}:has(.o_ai_assistant_thread .o_ai_assistant_answer_body) .o_ai_assistant_draft .o_field_widget[name=name] .o_input`,
            run() {
                if (isShown(`${APP} .o_ai_assistant_draft_toggle`)) {
                    throw new Error("A desktop shows the chat or draft toggle.");
                }
                if (!document.querySelector(`${APP} .o_ai_assistant_draft .o-mail-Form-chatter`)) {
                    throw new Error("The draft's form has no chatter to leave out: the check checks nothing.");
                }
                if (isShown(`${APP} .o_ai_assistant_draft .o-mail-Form-chatter`)) {
                    throw new Error("The draft's form shows its chatter in the pane.");
                }
                if (isShown(`${APP} .o_ai_assistant_draft .o_cp_pager`)) {
                    throw new Error("The draft's form shows a pager over its one record.");
                }
                checkNoSidewaysScroll();
            },
        },
        {
            content: "Attach a file to a question",
            trigger: `${APP} .o_ai_assistant_attach`,
            run() {
                // The picker is the browser's own: the file goes into the input the button opens.
                const input = document.querySelector(`${APP} .o_ai_assistant_file_input`);
                const transfer = new DataTransfer();
                transfer.items.add(new File(["part,quantity\n"], "parts.csv", { type: "text/csv" }));
                input.files = transfer.files;
                input.dispatchEvent(new Event("change"));
            },
        },
        {
            content: "Write the question",
            trigger: `${APP}:has(.o_ai_assistant_file:contains("parts.csv")) .o_ai_assistant_question_input`,
            run: `edit ${UNSENT_QUESTION}`,
        },
        {
            content: "Send it, and remove its file while it is read",
            trigger: `${APP} .o_ai_assistant_file_remove`,
            run() {
                document.querySelector(`${APP} .o_ai_assistant_send`).click();
                this.anchor.click();
            },
        },
        {
            content: "The question stays in the composer, unsent",
            trigger: `${APP}:not(:has(.o_ai_assistant_file)) .o_ai_assistant_send:enabled`,
            run() {
                const input = document.querySelector(`${APP} .o_ai_assistant_question_input`);
                if (input.value !== UNSENT_QUESTION) {
                    throw new Error("A question whose file was removed while it was read was sent.");
                }
            },
        },
        {
            content: "Clear the composer",
            trigger: `${APP} .o_ai_assistant_question_input`,
            run: "clear",
        },
        {
            content: "Empty the draft's name, which it requires",
            trigger: DRAFT_NAME,
            run: "clear",
        },
        {
            content: "A tool sets another draft while the form cannot be saved",
            trigger: `${APP} .o_ai_assistant_draft .o_form_button_save`,
            run: () => setDraft(OTHER_DRAFT),
        },
        {
            content: "The form keeps its changes, under the banner of the draft the tool set",
            trigger: `${APP} .o_ai_assistant_draft_waiting:contains("The assistant may have changed this draft.")`,
            run() {
                if (document.querySelector(DRAFT_NAME).value !== "") {
                    throw new Error("The draft the tool set replaced the changes of the form.");
                }
            },
        },
        {
            content: "Start a new chat, which cannot save the draft",
            trigger: `${APP} .o_ai_assistant_new_chat`,
            run: "click",
        },
        {
            content: "The app stays on the draft, its name marked invalid",
            trigger: `${APP} .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] .o_input`,
            run() {
                if (document.querySelector(`${APP} .o_ai_assistant_empty`)) {
                    throw new Error("A draft that could not be saved was left for a new chat.");
                }
            },
        },
        {
            content: "Edit the draft",
            trigger: DRAFT_NAME,
            run: `edit ${EDITED_DRAFT}`,
        },
        {
            content: "Save the draft",
            trigger: `${APP} .o_ai_assistant_draft .o_form_button_save`,
            run: "click",
        },
        {
            content: "Once saved, the pane shows the draft the tool set",
            trigger: `${DRAFT_NAME}:value("${OTHER_DRAFT}")`,
        },
        {
            content: "Empty the name of that draft",
            trigger: DRAFT_NAME,
            run: "clear",
        },
        {
            content: "A tool sets the first draft again while the form cannot be saved",
            trigger: `${APP} .o_ai_assistant_draft .o_form_button_cancel`,
            run: () => setDraft(EDITED_DRAFT),
        },
        {
            content: "The form keeps its changes, under the banner",
            trigger: `${APP} .o_ai_assistant_draft_waiting`,
        },
        {
            content: "Discard the changes",
            trigger: `${APP} .o_ai_assistant_draft .o_form_button_cancel`,
            run: "click",
        },
        {
            content: "Once discarded, the pane shows the draft the tool set, as stored",
            trigger: `${DRAFT_NAME}:value("${EDITED_DRAFT}")`,
        },
        {
            content: "A tool sets the other draft again",
            trigger: DRAFT_NAME,
            run: () => setDraft(OTHER_DRAFT),
        },
        {
            content: "The pane shows the other draft, its emptied name discarded",
            trigger: `${DRAFT_NAME}:value("${OTHER_DRAFT}")`,
        },
        {
            content: "Edit that draft",
            trigger: DRAFT_NAME,
            run: `edit ${OTHER_DRAFT} Edited`,
        },
        {
            content: "Start a new chat, which saves the draft first",
            trigger: `${APP} .o_ai_assistant_new_chat`,
            run: "click",
        },
        {
            content: "A new chat has no draft",
            trigger: `${APP} .o_ai_assistant_empty`,
            run() {
                if (document.querySelector(`${APP} .o_ai_assistant_draft`)) {
                    throw new Error("A new chat shows the draft of another conversation.");
                }
            },
        },
    ],
});

tours.add("ai_assistant_mode_draft_phone_tour", {
    steps: () => [
        ...openedInTheMode,
        {
            content: "A phone shows the chat, with a toggle to the draft",
            trigger: `${APP}:has(.o_ai_assistant_thread .o_ai_assistant_answer_body) .o_ai_assistant_draft_toggle .o_ai_assistant_show_draft`,
            run(helpers) {
                if (isShown(`${APP} .o_ai_assistant_draft`)) {
                    throw new Error("A phone shows the draft beside the chat.");
                }
                checkNoSidewaysScroll();
                return helpers.click();
            },
        },
        {
            content: "The draft takes the screen in place of the chat",
            trigger: DRAFT_NAME,
            run() {
                if (isShown(`${APP} .o_ai_assistant_thread`)) {
                    throw new Error("A phone shows the chat beside the draft.");
                }
                if (isShown(`${APP} .o_ai_assistant_draft .o_cp_pager`)) {
                    throw new Error("The draft's form shows a pager over its one record.");
                }
                checkNoSidewaysScroll();
            },
        },
    ],
});
