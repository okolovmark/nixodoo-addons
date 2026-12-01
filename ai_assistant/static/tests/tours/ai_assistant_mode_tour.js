/** @odoo-module */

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
const EDITED_DRAFT = "AI Assistant Draft Edited";
const OTHER_DRAFT = "AI Assistant Draft Beta";
const UNSENT_QUESTION = "Draft the parts.";

/** Tell the app, as a tool would, that the conversation's draft is the contact `name`; mark the body `marker`. */
async function setDraft(name, marker) {
    const { orm, bus_service: bus } = odoo.__WOWL_DEBUG__.root.env.services;
    const [[conversation], [draft]] = await Promise.all([
        orm.searchRead("ai.conversation", [["assistant_mode", "=", "test_drafting"]], ["id"]),
        orm.searchRead("res.partner", [["name", "=", name]], ["display_name"]),
    ]);
    bus.trigger("notification", [
        {
            type: "ai_assistant/app_draft",
            payload: {
                conversation_id: conversation.id,
                draft: { model: "res.partner", id: draft.id, name: draft.display_name },
            },
        },
    ]);
    document.body.classList.add(marker);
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
        content: "Attach a file to a question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_attach",
        run: () => {
            const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_file_input");
            const transfer = new DataTransfer();
            transfer.items.add(new File(["part,quantity\n"], "parts.csv", { type: "text/csv" }));
            input.files = transfer.files;
            input.dispatchEvent(new Event("change"));
        },
    },
    {
        content: "Write the question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_file",
        run: `text ${UNSENT_QUESTION}`,
    },
    {
        content: "Send it, and remove its file while it is read",
        trigger: ".o_ai_assistant_app .o_ai_assistant_file_remove",
        run: () => {
            document.querySelector(".o_ai_assistant_app .o_ai_assistant_send").click();
            document.querySelector(".o_ai_assistant_app .o_ai_assistant_file_remove").click();
        },
    },
    {
        content: "The question stays in the composer, unsent",
        trigger: ".o_ai_assistant_app .o_ai_assistant_send:not([disabled])",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_composer:not(:has(.o_ai_assistant_file))",
        run: () => {
            const input = document.querySelector(".o_ai_assistant_app .o_ai_assistant_question_input");
            if (input.value !== UNSENT_QUESTION) {
                throw new Error("A question whose file was removed while it was read was sent.");
            }
            input.value = "";
            input.dispatchEvent(new Event("input"));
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
        content: "The app stays on the draft, its name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] input",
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
        content: "Save the draft",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_form_button_save",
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
        content: "The form keeps its changes, its name marked invalid",
        trigger: ".o_ai_assistant_app .o_ai_assistant_draft .o_field_widget.o_field_invalid[name=name] input",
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
]);
