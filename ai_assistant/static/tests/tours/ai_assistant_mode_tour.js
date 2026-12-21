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
// Kept in step with MODE and MODE_LINK of test_ai_assistant_modes.py.
const INTRO = "Turn a parts file into a draft to review.";
const STEPS = ["Attach the parts file.", "Check the draft beside the chat.", "Press Confirm when it is right."];
// The first wraps on a phone.
const EXAMPLES = [
    "Draft the parts of this file and say which of them the catalogue does not hold yet",
    "The screw is M3, not M4",
];
const LINK = { label: "How test drafting works", url: "/odoo/res.partner" };
const NEW_TAB_HINT = "(opens in a new tab)";
const GENERAL_LINE = "Ask about your data or how Odoo works here.";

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
        content: "The conversation shows its messages, not the mode's intro",
        trigger: `${APP} .o_ai_assistant_question:contains("Draft it.")`,
        run() {
            if (document.querySelector(`${APP} :is(.o_ai_assistant_intro, .o_ai_assistant_example)`)) {
                throw new Error("A conversation with messages shows the mode's intro or examples.");
            }
        },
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

function checkTexts(selector, expected) {
    const texts = [...document.querySelectorAll(`${APP} .o_ai_assistant_intro ${selector}`)].map((element) =>
        element.textContent.trim()
    );
    if (JSON.stringify(texts) !== JSON.stringify(expected)) {
        throw new Error(`The intro shows ${JSON.stringify(texts)} as ${selector}, not ${JSON.stringify(expected)}.`);
    }
}

/** Check that the example buttons of `intro` are a group labelled by its own "Try:". */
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
}

function checkIntro() {
    const firstHeading = document.querySelector("h1, h2, h3, h4, h5, h6");
    if (firstHeading?.tagName !== "H1" || !firstHeading.matches(`${APP} .o_ai_assistant_intro_label`)) {
        throw new Error(`The page's first heading is ${firstHeading?.outerHTML}, not the intro's h1.`);
    }
    checkTexts(".o_ai_assistant_intro_text", [INTRO]);
    checkTexts("ol li", STEPS);
    checkTexts(".o_ai_assistant_try", ["Try:"]);
    checkTexts(".o_ai_assistant_example", EXAMPLES);
    checkTexts(".o_ai_assistant_mode_link", [`${LINK.label} ${NEW_TAB_HINT}`]);
    const link = document.querySelector(`${APP} .o_ai_assistant_mode_link`);
    if (link.getAttribute("href") !== LINK.url || link.target !== "_blank" || link.rel !== "noopener") {
        throw new Error("The link does not open the mode's page in a new tab.");
    }
    const hint = link.querySelector(".visually-hidden");
    if (
        hint?.textContent.trim() !== NEW_TAB_HINT ||
        link.querySelector("[data-icon=open_in_new]").getAttribute("aria-hidden") !== "true"
    ) {
        throw new Error("The link tells only by its icon that it opens a new tab.");
    }
    const hintRect = hint.getBoundingClientRect();
    if (hintRect.width > 1 || hintRect.height > 1) {
        throw new Error(`The link's hint for screen readers shows, ${hintRect.width}x${hintRect.height} px.`);
    }
    checkExamplesGroup(document.querySelector(`${APP} .o_ai_assistant_intro`));
    const thread = document.querySelector(`${APP} .o_ai_assistant_thread`);
    if (thread.textContent.includes(GENERAL_LINE) || thread.querySelector(".o_ai_assistant_empty [data-icon=forum]")) {
        throw new Error("A mode with an intro shows the app's own empty chat.");
    }
    checkNoSidewaysScroll();
    // The chat scrolls on its own: an element wider than it scrolls the chat, not the page.
    const messages = thread.querySelector(".o_ai_assistant_messages");
    const right = messages.getBoundingClientRect().left + messages.clientWidth;
    const intro = messages.querySelector(".o_ai_assistant_intro");
    // A visually hidden text is clipped to a pixel, so it is wider than its box by design.
    const wideElements = [intro, ...intro.querySelectorAll("*")].filter(
        (element) =>
            !element.closest(".visually-hidden") &&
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
    const messages = document.querySelector(`${APP} .o_ai_assistant_messages`);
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
    const isMessagesScrolled = messages.scrollTop > 0;
    chat.style.maxHeight = "";
    messages.scrollTop = 0;
    if (scrolledBoxes.length) {
        throw new Error(`Going to the link's hint scrolls a box around the messages: ${scrolledBoxes.join(", ")}.`);
    }
    if (!isMessagesScrolled) {
        throw new Error(
            "Going to the link's hint leaves the messages unscrolled: the hint is placed outside them, or the chat is tall enough for the intro."
        );
    }
}

const goToTheHint = {
    content: "Going to the link's hidden hint scrolls the messages alone",
    trigger: `${APP} .o_ai_assistant_intro .o_ai_assistant_mode_link`,
    run: checkHintScrollsWithMessages,
};

const pickAnExample = [
    {
        content: "Pick an example",
        trigger: `${APP} .o_ai_assistant_example:contains("${EXAMPLES[1]}")`,
        run(helpers) {
            // A desktop focuses the composer as the chat opens: blurred, only the pick can focus it again.
            document.activeElement.blur();
            if (document.activeElement === document.querySelector(`${APP} .o_ai_assistant_question_input`)) {
                throw new Error("The composer kept the focus before an example was picked.");
            }
            return helpers.click();
        },
    },
    {
        content: "The example is in the composer, focused and not sent",
        trigger: `${APP} .o_ai_assistant_question_input:value("${EXAMPLES[1]}")`,
        run() {
            if (this.anchor.value !== EXAMPLES[1]) {
                throw new Error(`The composer holds "${this.anchor.value}", not the example picked.`);
            }
            if (document.activeElement !== this.anchor) {
                throw new Error("The composer is not focused after an example was picked.");
            }
            if (
                !document.querySelector(`${APP} .o_ai_assistant_intro`) ||
                document.querySelector(`${APP} .o_ai_assistant_question`)
            ) {
                throw new Error("Picking an example sent it.");
            }
        },
    },
];

tours.add("ai_assistant_mode_intro_tour", {
    steps: () => [
        {
            content: "A new chat beside the list introduces the mode",
            trigger: `${APP}:has(.o_ai_assistant_sidebar:visible) .o_ai_assistant_intro .o_ai_assistant_intro_label:contains("Test drafting")`,
            run: checkIntro,
        },
        goToTheHint,
        ...pickAnExample,
    ],
});

tours.add("ai_assistant_mode_plain_tour", {
    steps: () => [
        {
            content: "A new chat in a mode without an intro shows the icon and the mode's name alone",
            trigger: `${APP} .o_ai_assistant_empty .o_ai_assistant_mode_name:contains("Test plain")`,
            run() {
                const empty = document.querySelector(`${APP} .o_ai_assistant_empty`);
                if (!empty.querySelector("[data-icon=forum]") || empty.textContent.trim() !== "Test plain") {
                    throw new Error("The empty chat shows more than the icon and the mode's name.");
                }
                const introParts = ".o_ai_assistant_intro, .o_ai_assistant_steps, .o_ai_assistant_example";
                if (document.querySelector(`${APP} :is(${introParts})`)) {
                    throw new Error("A mode without an intro shows steps or examples.");
                }
            },
        },
    ],
});

tours.add("ai_assistant_mode_intro_phone_tour", {
    steps: () => [
        {
            content: "A phone opens on the list: start a new chat",
            trigger: `${APP}:has(.o_ai_assistant_sidebar:visible) .o_ai_assistant_new_chat:visible`,
            run: "click",
        },
        {
            content: "The new chat introduces the mode, with no sideways scroll",
            trigger: `${APP} .o_ai_assistant_intro .o_ai_assistant_intro_label:contains("Test drafting")`,
            run: checkIntro,
        },
        goToTheHint,
        ...pickAnExample,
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
