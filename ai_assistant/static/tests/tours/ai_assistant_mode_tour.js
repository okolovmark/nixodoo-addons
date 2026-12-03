/** @odoo-module */

import tour from "web_tour.tour";
import { templates } from "@web/core/assets";

import { App } from "@odoo/owl";

import { AiAssistantThread } from "@ai_assistant/components/ai_assistant_thread/ai_assistant_thread";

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

/** Tell the app, as a tool would, that the conversation's draft is the contact `name`; mark the body `marker`. */
async function setDraft(name, marker) {
    const { orm, bus_service: bus } = odoo.__WOWL_DEBUG__.root.env.services;
    const [[conversation], [draft]] = await Promise.all([
        orm.searchRead("ai.conversation", [["assistant_mode", "=", MODE_KEY]], ["id"]),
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

const goToTheHint = {
    content: "Going to the link's hidden hint scrolls the messages alone",
    trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
    extra_trigger: ".o_ai_assistant_app .o_ai_assistant_intro .o_ai_assistant_mode_link",
    run: checkHintScrollsWithMessages,
};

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
        templates,
        dev: env.debug,
        translatableAttributes: ["data-tooltip"],
        translateFn: env._t,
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

tour.register("ai_assistant_mode_intro_tour", { test: true }, [
    {
        content: "A new chat beside the list introduces the mode",
        trigger: '.o_ai_assistant_app .o_ai_assistant_intro .o_ai_assistant_intro_label:contains("Test drafting")',
        extra_trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar",
        run: checkIntro,
    },
    goToTheHint,
    {
        content: "A second thread in the mode labels its examples by its own Try",
        trigger: ".o_ai_assistant_app .o_ai_assistant_intro",
        run: checkSecondThread,
    },
    // A tour does not wait for a step's async run: the next step waits for the check to end.
    {
        content: "The second thread's check is done",
        trigger: "body.o_ai_assistant_tour_second_thread_checked",
        run: () => {},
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
    goToTheHint,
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
