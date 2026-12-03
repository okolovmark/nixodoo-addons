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
// Kept in step with MODE and MODE_LINK of test_ai_assistant_modes.py.
const INTRO = "Turn a parts file into a draft to review.";
const STEPS = ["Attach the parts file.", "Check the draft beside the chat.", "Press Confirm when it is right."];
// The first wraps on a phone.
const EXAMPLES = [
    "Draft the parts of this file and say which of them the catalogue does not hold yet",
    "The screw is M3, not M4",
];
const LINK = { label: "How test drafting works", url: "/web#model=res.partner&view_type=list" };
const GENERAL_LINE = "Ask about your data or how Odoo works here.";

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
        content: "The conversation shows its messages, not the mode's intro",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("Draft it.")',
        extra_trigger: '.o_ai_assistant_app .o_ai_assistant_answer_body:contains("Drafted.")',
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

function checkTexts(selector, expected) {
    const texts = [...document.querySelectorAll(`.o_ai_assistant_app .o_ai_assistant_intro ${selector}`)].map(
        (element) => element.textContent.trim()
    );
    if (JSON.stringify(texts) !== JSON.stringify(expected)) {
        throw new Error(`The intro shows ${JSON.stringify(texts)} as ${selector}, not ${JSON.stringify(expected)}.`);
    }
}

function checkIntro() {
    checkTexts(".o_ai_assistant_intro_text", [INTRO]);
    checkTexts("ol li", STEPS);
    checkTexts(".o_ai_assistant_try", ["Try:"]);
    checkTexts(".o_ai_assistant_example", EXAMPLES);
    checkTexts(".o_ai_assistant_mode_link", [LINK.label]);
    const link = document.querySelector(".o_ai_assistant_app .o_ai_assistant_mode_link");
    if (link.getAttribute("href") !== LINK.url || link.target !== "_blank" || link.rel !== "noopener") {
        throw new Error("The link does not open the mode's page in a new tab.");
    }
    const thread = document.querySelector(".o_ai_assistant_app .o_ai_assistant_thread");
    if (thread.textContent.includes(GENERAL_LINE) || thread.querySelector(".o_ai_assistant_empty .fa-comments-o")) {
        throw new Error("A mode with an intro shows the app's own empty chat.");
    }
    checkNoSidewaysScroll();
    // The tour's own tooltip, beside its trigger, may reach past the edge: only the intro's elements count.
    const messages = thread.querySelector(".o_ai_assistant_messages");
    const right = messages.getBoundingClientRect().left + messages.clientWidth;
    const intro = messages.querySelector(".o_ai_assistant_intro");
    const wideElements = [intro, ...intro.querySelectorAll("*")].filter(
        (element) =>
            !element.closest(".o_tooltip") &&
            (element.getBoundingClientRect().right > right + 0.5 || element.scrollWidth > element.clientWidth + 1)
    );
    if (wideElements.length) {
        const classes = wideElements.map((element) => element.className).join(", ");
        throw new Error(`The intro reaches past the chat's edge: ${classes}.`);
    }
}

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
        trigger: `.o_ai_assistant_app .o_ai_assistant_question_input:propValue("${EXAMPLES[1]}")`,
        extra_trigger: "body.o_ai_assistant_tour_example_picked",
        run: checkExampleInComposerOnly,
    },
];

tour.register("ai_assistant_mode_intro_tour", { test: true }, [
    {
        content: "A new chat beside the list introduces the mode",
        trigger: '.o_ai_assistant_app .o_ai_assistant_intro .o_ai_assistant_intro_label:contains("Test drafting")',
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar",
        run: checkIntro,
    },
    ...pickAnExample,
]);

tour.register("ai_assistant_mode_plain_tour", { test: true }, [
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
]);

tour.register("ai_assistant_mode_intro_phone_tour", { test: true }, [
    {
        content: "A phone opens on the list: start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar",
    },
    {
        content: "The new chat introduces the mode, with no sideways scroll",
        trigger: '.o_ai_assistant_app .o_ai_assistant_intro .o_ai_assistant_intro_label:contains("Test drafting")',
        run: checkIntro,
    },
    ...pickAnExample,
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
