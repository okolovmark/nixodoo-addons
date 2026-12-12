import { registry } from "@web/core/registry";

import {
    catchConsoleError,
    deliverBusNotification,
    holdMethodCall,
    isConnectionLostRejected,
    noticeSteps,
} from "@ai_assistant/../tests/tours/ai_assistant_mode_tour";

// Enter sends from the state, whatever the DOM shows of Send.
function pressEnter() {
    this.anchor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
}

// The test answers as soon as the question is asked, faster than a step is checked: an observer
// records the pending message instead. On window, so a page reload loses it.
function watchPendingAndPressEnter() {
    window.testAiAssistantSeen = { pending: false };
    new MutationObserver(() => {
        if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
            window.testAiAssistantSeen.pending = true;
        }
    }).observe(document.body, { childList: true, subtree: true });
    pressEnter.call(this);
}

function checkPendingWasReplaced() {
    if (!window.testAiAssistantSeen || !window.testAiAssistantSeen.pending) {
        throw new Error("The answer did not replace a pending question on the same page.");
    }
    if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
        throw new Error("The question still shows as pending.");
    }
}

// Brings each question's answer over the bus, client side, before the app_ask response reaches the
// thread: the order a fast answer job may take. Set before the thread takes the orm service.
function answerEachQuestionBeforeItsResponse(actions) {
    const { orm } = odoo.__WOWL_DEBUG__.root.env.services;
    const call = orm.call;
    let answerCount = 0;
    orm.call = async function (model, method, ...args) {
        const result = await call.call(this, model, method, ...args);
        if (method === "app_ask") {
            answerCount += 1;
            const answer_html = `<p>Early answer ${answerCount}.</p>`;
            deliverBusNotification("ai_assistant/app_answer", {
                conversation_id: result.conversation.id,
                exchange_id: result.message.id,
                message: { ...result.message, state: "answered", answer_html },
            });
        }
        return result;
    };
    actions.click();
}

function checkNothingPending() {
    if (document.querySelector(".o_ai_assistant_app .o_ai_assistant_pending")) {
        throw new Error("A question still shows as pending.");
    }
}

function askInANewChat(question, openAppsMenu = undefined) {
    return [
        {
            content: "The page the tour starts on is loaded: its load would close web_responsive's apps menu",
            trigger: ".o_action_manager > div",
        },
        {
            content: "Open the apps menu",
            trigger: ".o_navbar_apps_menu button",
            run: openAppsMenu || "click",
        },
        {
            content: "Open the AI Assistant app",
            trigger: '[data-menu-xmlid="ai_assistant.ai_assistant_app_menu"]',
            run: "click",
        },
        {
            content: "Start a new chat",
            trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
            run: "click",
        },
        {
            content: "Write the question",
            trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
            run: `edit ${question}`,
        },
        {
            content: "Send it with Enter, watching for its pending message",
            trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
            run: watchPendingAndPressEnter,
        },
    ];
}

registry.category("web_tour.tours").add("ai_assistant_app_tour", {
    steps: () => [
    ...askInANewChat("How many contacts do we have in Belgium?"),
    {
        content: "The question shows, waiting for its answer",
        trigger: ".o_ai_assistant_app .o_ai_assistant_pending",
    },
    {
        content: "The question shows, waiting for its answer",
        trigger:
            '.o_ai_assistant_app .o_ai_assistant_question:contains("How many contacts do we have in Belgium?")',
    },
    {
        content: "The conversation is listed under its first question",
        trigger:
            '.o_ai_assistant_conversation.active:contains("How many contacts do we have in Belgium?")',
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_app_answer_tour", {
    steps: () => [
    ...askInANewChat("Which country is AI Assistant Tour Acme in?"),
    {
        content: "The answer replaces the pending question, without a reload",
        trigger: '.o_ai_assistant_app .o_ai_assistant_answer_body:contains("Tour Acme is in Belgium.")',
        run: checkPendingWasReplaced,
    },
    {
        content: "The composer takes the next question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: "edit And its capital?",
    },
    {
        content: "Send it with Enter",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: pressEnter,
    },
    {
        content: "The next question was sent",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("And its capital?")',
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_app_early_answer_tour", {
    steps: () => [
    ...askInANewChat("Which country is AI Assistant Tour Acme in?", answerEachQuestionBeforeItsResponse),
    {
        content: "A new chat keeps the answer that came first, once its conversation has loaded",
        trigger: ".o_ai_assistant_conversation.active",
    },
    {
        content: "A new chat keeps the answer that came first, once its conversation has loaded",
        trigger: '.o_ai_assistant_app .o_ai_assistant_answer_body:contains("Early answer 1.")',
        run: checkNothingPending,
    },
    {
        content: "Write the next question",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: "edit And its capital?",
    },
    {
        content: "Send it with Enter: the composer waits for nothing",
        trigger: ".o_ai_assistant_app .o_ai_assistant_question_input",
        run: pressEnter,
    },
    {
        content: "The conversation keeps the answer that came first, once",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("And its capital?")',
    },
    {
        content: "The conversation keeps the answer that came first, once",
        trigger: '.o_ai_assistant_app .o_ai_assistant_answer_body:contains("Early answer 2.")',
        run: () => {
            checkNothingPending();
            if (document.querySelectorAll(".o_ai_assistant_app .o_ai_assistant_question").length !== 2) {
                throw new Error("A question shows twice.");
            }
        },
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_app_refused_tour", {
    steps: () => [
    ...askInANewChat("Which country is AI Assistant Tour Acme in?"),
    {
        content: "The refusal shows in place of the answer",
        trigger:
            '.o_ai_assistant_app .o_ai_assistant_answer_body:contains("you no longer have access to the AI Assistant")',
        run: checkPendingWasReplaced,
    },
    {
        // A step's trigger is looked for in an open dialog: an error dialog would hide this button.
        content: "No error dialog: start a new chat",
        trigger: ".o_ai_assistant_app .o_ai_assistant_new_chat",
        run: "click",
    },
    {
        content: "The new chat is empty, with no dialog open",
        trigger: ".o_ai_assistant_app .o_ai_assistant_empty",
        run: () => {
            if (document.querySelector(".o_dialog")) {
                throw new Error("A dialog opened after the refusal.");
            }
        },
    },
],
});

function checkReplyIsAQuoteAboveItsAnswer() {
    const questions = document.querySelectorAll(".o_ai_assistant_app .o_ai_assistant_question");
    if (questions.length !== 1) {
        throw new Error("The new answer shows its question as a new one.");
    }
    const answerBody = this.anchor
        .closest(".o_ai_assistant_answer")
        .querySelector(".o_ai_assistant_answer_body");
    if (!answerBody.textContent.includes("The right answer.")) {
        throw new Error("The quote is not above the new answer.");
    }
}

registry.category("web_tour.tours").add("ai_assistant_app_reply_tour", {
    steps: () => [
    {
        content: "The notification's link opens the app, by its name, on the conversation",
        trigger: '.o_control_panel .o_last_breadcrumb_item.active:contains("AI Assistant")',
    },
    {
        content: "The notification's link opens the app, by its name, on the conversation",
        trigger: '.o_ai_assistant_conversation.active:contains("Which country is AI Assistant Tour Acme in?")',
    },
    {
        content: "The new answer quotes the question it answers again, with its date",
        trigger:
            '.o_ai_assistant_app .o_ai_assistant_reply_quote:contains("New answer to your question of"):contains("Which country is AI Assistant Tour Acme in?")',
        run: checkReplyIsAQuoteAboveItsAnswer,
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_inbox_tour", {
    steps: () => [
    {
        // Odoo 19's Discuss opens a new user on their chat with OdooBot.
        content: "Open the Inbox",
        trigger: ".o-mail-Mailbox[data-mailbox-id='inbox']",
        run: "click",
    },
    {
        content: "Open the conversation the new answer was posted on, from the Inbox",
        trigger: '.o-mail-Message:contains("has a new answer to your question") .o-mail-Message-header a[href*="ai.conversation"]',
        run: "click",
    },
    {
        content: "The app opens on the conversation, with the new answer, and not its form",
        trigger: ".o_ai_assistant_app .o_ai_assistant_reply_quote",
    },
    {
        content: "The app opens on the conversation, with the new answer, and not its form",
        trigger: '.o_ai_assistant_conversation.active:contains("Which country is AI Assistant Tour Acme in?")',
        run: () => {
            if (document.querySelector(".o_form_view, .o_dialog")) {
                throw new Error("The conversation's form or a dialog opened.");
            }
        },
    },
],
});

function checkTheAppsOwnEmptyChat() {
    const empty = document.querySelector(".o_ai_assistant_app .o_ai_assistant_empty");
    for (const line of [
        "Ask about your data or how Odoo works here.",
        "The AI Assistant reads with your access rights and changes nothing.",
    ]) {
        if (!empty.textContent.includes(line)) {
            throw new Error(`The app's empty chat lacks "${line}"`);
        }
    }
    if (document.querySelector(".o_ai_assistant_app :is(.o_ai_assistant_intro, .o_ai_assistant_example)")) {
        throw new Error("The app's empty chat shows a mode's intro or examples.");
    }
}

registry.category("web_tour.tours").add("ai_assistant_app_gone_tour", {
    steps: () => [
    {
        content: "A link to a deleted conversation opens the app on its list, a new chat, and no error",
        trigger: ".o_ai_assistant_app .o_ai_assistant_sidebar",
    },
    {
        content: "A link to a deleted conversation opens the app on its list, a new chat, and no error",
        trigger: ".o_ai_assistant_app .o_ai_assistant_empty",
        run: () => {
            if (document.querySelector(".o_dialog, .o_ai_assistant_conversation.active")) {
                throw new Error("A dialog opened, or a conversation shows as open.");
            }
            checkTheAppsOwnEmptyChat();
        },
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_app_older_tour", {
    steps: () => [
    {
        content: "A link to a conversation older than the list holds opens it, listed and named",
        trigger: '.o_ai_assistant_conversation.active:contains("Older question?")',
    },
    {
        content: "A link to a conversation older than the list holds opens it, listed and named",
        trigger: '.o_ai_assistant_app .o_ai_assistant_title:contains("Older question?")',
    },
    {
        content: "Its questions and answers show",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("Older question?")',
    },
],
});

/** Check that the panel is a modal dialog labelled by its title, an h2 right after the form's h1 among the shown headings. */
function checkPanelTitle() {
    const panel = document.querySelector(".o_ai_assistant_panel");
    const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].filter(
        (heading) => heading.getClientRects().length
    );
    const title = headings.find((heading) => panel.contains(heading));
    const labelId = panel.getAttribute("aria-labelledby");
    if (
        panel.getAttribute("role") !== "dialog" ||
        panel.getAttribute("aria-modal") !== "true" ||
        !title ||
        document.getElementById(labelId) !== title ||
        document.querySelectorAll(`[id="${labelId}"]`).length !== 1 ||
        title.textContent.trim() !== "AI Assistant"
    ) {
        throw new Error(`The panel is not a modal dialog labelled by its title (${labelId}).`);
    }
    const screenHeading = headings[headings.indexOf(title) - 1];
    if (screenHeading?.tagName !== "H1" || !screenHeading.closest(".o_form_view") || title.tagName !== "H2") {
        throw new Error(`The panel's title is an ${title.tagName} after the screen's ${screenHeading?.outerHTML}.`);
    }
}

registry.category("web_tour.tours").add("ai_assistant_panel_tour", {
    steps: () => [
    {
        content: "Open the quick panel from the systray",
        trigger: ".o_form_view",
    },
    {
        content: "Open the quick panel from the systray",
        trigger: ".o_ai_assistant_systray a",
        run: "click",
    },
    {
        content: "The panel names the record on screen",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_screen:contains("AI Assistant Tour Partner")',
    },
    {
        content: "The panel is a dialog labelled by its title, one heading level under the form's",
        trigger: ".o_ai_assistant_panel .offcanvas-title",
        run: checkPanelTitle,
    },
    {
        content: "Write the question",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: "edit Where is this company?",
    },
    {
        content: "Send it with Enter",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: pressEnter,
    },
    {
        content: "The question shows, waiting for its answer",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_pending",
    },
    {
        content: "The question shows, waiting for its answer",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_question:contains("Where is this company?")',
    },
],
});

let releaseRequest = null;

/** Mark the body `marker` half a second from now, time enough for a response to show. */
function markSettled(marker) {
    setTimeout(() => document.body.classList.add(marker), 500);
}

/** The texts of the questions `selector`'s thread shows. */
function shownQuestions(selector) {
    return [...document.querySelectorAll(`${selector} .o_ai_assistant_question`)].map((question) =>
        question.textContent.trim()
    );
}

// The owner's two conversations, each with one question: "First question?" and "Second question?".
registry.category("web_tour.tours").add("ai_assistant_app_back_and_forth_tour", {
    steps: () => [
    {
        content: "The app opens on the first conversation",
        trigger: '.o_ai_assistant_conversation.active:contains("First question?")',
    },
    {
        content: "The app opens on the first conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("First question?")',
    },
    {
        content: "Open the second, its messages held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Second question?")',
        run: (actions) => {
            releaseRequest = holdMethodCall("app_messages", "messages");
            actions.click();
        },
    },
    {
        content: "While they load, open the first again",
        trigger: "body.o_ai_assistant_tour_messages_held",
    },
    {
        content: "While they load, open the first again",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("First question?")',
        run: "click",
    },
    {
        content: "Once the app has had time to show it, the second's messages come",
        trigger: ".o_ai_assistant_app",
        run: () => setTimeout(() => releaseRequest(), 500),
    },
    {
        content: "They are answered",
        trigger: "body.o_ai_assistant_tour_messages_answered",
        run: () => markSettled("o_ai_assistant_tour_messages_settled"),
    },
    {
        content: "The app shows the first conversation, with its own question",
        trigger: "body.o_ai_assistant_tour_messages_settled .o_ai_assistant_app",
        run: () => {
            const title = document.querySelector(".o_ai_assistant_app .o_ai_assistant_title").textContent.trim();
            const questions = shownQuestions(".o_ai_assistant_app");
            if (title !== "First question?" || questions.join() !== "First question?") {
                throw new Error(`The app shows "${title}" with the questions ${questions.join(", ")}.`);
            }
        },
    },
],
});

// The owner's latest conversation was asked from the partner on screen: "Where is this company?".
registry.category("web_tour.tours").add("ai_assistant_panel_new_chat_tour", {
    steps: () => [
    {
        content: "Open the quick panel from the systray",
        trigger: ".o_form_view",
    },
    {
        content: "Open the quick panel from the systray",
        trigger: ".o_ai_assistant_systray a",
        run: "click",
    },
    {
        content: "It continues the conversation of this screen",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_question:contains("Where is this company?")',
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: "edit Who owns it?",
    },
    {
        content: "Send it with Enter, the request held",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run() {
            releaseRequest = holdMethodCall("app_ask", "ask");
            pressEnter.call(this);
        },
    },
    {
        content: "While it is sent, start a new chat",
        trigger: "body.o_ai_assistant_tour_ask_held",
    },
    {
        content: "While it is sent, start a new chat",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_panel_new_chat",
        run: "click",
    },
    {
        content: "Once it shows, the question is sent",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_empty",
        run: () => releaseRequest(),
    },
    {
        content: "It is answered",
        trigger: "body.o_ai_assistant_tour_ask_answered",
        run: () => markSettled("o_ai_assistant_tour_ask_settled"),
    },
    {
        content: "The panel stays on the new chat, empty",
        trigger: "body.o_ai_assistant_tour_ask_settled .o_ai_assistant_panel .o_ai_assistant_empty",
        run: () => {
            const questions = shownQuestions(".o_ai_assistant_panel");
            if (questions.length) {
                throw new Error(`The panel's new chat shows ${questions.join(", ")}.`);
            }
        },
    },
    {
        content: "Write the new chat's question",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: "edit And since when?",
    },
    {
        content: "Send it with Enter",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: pressEnter,
    },
    {
        content: "It shows alone, waiting for its answer",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_pending",
    },
    {
        content: "It shows alone, waiting for its answer",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_question:contains("And since when?")',
        run: () => {
            const questions = shownQuestions(".o_ai_assistant_panel");
            if (questions.join() !== "And since when?") {
                throw new Error(`The panel's new conversation shows ${questions.join(", ")}.`);
            }
        },
    },
],
});

// The owner's conversation of the contact on screen, "Where is this company?"; every question fails with
// "The AI Assistant is away."
registry.category("web_tour.tours").add("ai_assistant_panel_failed_ask_tour", {
    steps: () => [
    {
        content: "Open the quick panel from the systray",
        trigger: ".o_form_view",
    },
    {
        content: "Open the quick panel from the systray",
        trigger: ".o_ai_assistant_systray a",
        run: "click",
    },
    {
        content: "It continues the conversation of this screen",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_question:contains("Where is this company?")',
    },
    {
        content: "Write a question",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: "edit Who owns it?",
    },
    {
        content: "Send it with Enter, the request held",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run() {
            releaseRequest = holdMethodCall("app_ask", "ask");
            pressEnter.call(this);
        },
    },
    {
        content: "While it is sent, start a new chat",
        trigger: "body.o_ai_assistant_tour_ask_held",
    },
    {
        content: "While it is sent, start a new chat",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_panel_new_chat",
        run: "click",
    },
    {
        content: "Once it shows, the question fails",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_empty",
        run: () => releaseRequest(),
    },
    ...noticeSteps('The question for "Where is this company?" was not sent', "Who owns it?"),
    {
        content: "Close the panel, the question still in its composer",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_question_input:value("Who owns it?")',
    },
    {
        content: "Close the panel, the question still in its composer",
        trigger: ".o_ai_assistant_panel .btn-close",
        run: "click",
    },
    ...noticeSteps('The question for "Where is this company?" was not sent', "Who owns it?", {
        hasDialog: false,
        isSticky: true,
    }),
    {
        content: "Open the quick panel again",
        trigger: ".o_ai_assistant_systray a",
        run: "click",
    },
    {
        content: "Write the question in the conversation of this screen",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_question:contains("Where is this company?")',
    },
    {
        content: "Write the question in the conversation of this screen",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: "edit Who owns it?",
    },
    {
        content: "Send it with Enter, the request held",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run() {
            releaseRequest = holdMethodCall("app_ask", "gone_ask");
            pressEnter.call(this);
        },
    },
    {
        content: "While it is sent, close the panel",
        trigger: "body.o_ai_assistant_tour_gone_ask_held",
    },
    {
        content: "While it is sent, close the panel",
        trigger: ".o_ai_assistant_panel .btn-close",
        run: "click",
    },
    {
        content: "Once the panel is gone, the question fails",
        trigger: "body:not(:has(.o_ai_assistant_panel))",
        run: () => releaseRequest(),
    },
    ...noticeSteps('The question for "Where is this company?" was not sent', "Who owns it?", { isSticky: true }),
    {
        content: "Open the quick panel again",
        trigger: ".o_ai_assistant_systray a",
        run: "click",
    },
    {
        content: "Write the question in the conversation of this screen",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_question:contains("Where is this company?")',
    },
    {
        content: "Write the question in the conversation of this screen",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: "edit Who owns it?",
    },
    {
        content: "Send it with Enter",
        trigger: ".o_ai_assistant_panel .o_ai_assistant_question_input",
        run: pressEnter,
    },
    {
        content: "Odoo shows the failure; the panel says no more, the employee still there; close it",
        trigger: '.o_error_dialog:contains("The AI Assistant is away.")',
    },
    {
        content: "Odoo shows the failure; the panel says no more, the employee still there; close it",
        trigger: ".o-default-button",
        run: (actions) => {
            if (document.querySelector(".o_notification")) {
                throw new Error("A question that failed where it was asked is said not sent.");
            }
            actions.click();
        },
    },
    {
        content: "Close the panel, the question in its composer",
        trigger: 'body:not(:has(.modal)) .o_ai_assistant_panel .o_ai_assistant_question_input:value("Who owns it?")',
    },
    {
        content: "Close the panel, the question in its composer",
        trigger: ".o_ai_assistant_panel .btn-close",
        run: "click",
    },
    ...noticeSteps('The question for "Where is this company?" was not sent', "Who owns it?", {
        hasDialog: false,
        isSticky: true,
    }),
],
});

// The owner's two conversations, each with one question: "First question?" and "Second question?"; the app opened on
// the first.
registry.category("web_tour.tours").add("ai_assistant_app_failed_load_tour", {
    steps: () => [
    {
        content: "The app shows the first conversation",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("First question?")',
    },
    {
        content: "Open the second, its messages held",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Second question?")',
        run: (actions) => {
            releaseRequest = holdMethodCall("app_messages", "messages");
            actions.click();
        },
    },
    {
        content: "The connection is lost",
        trigger: "body.o_ai_assistant_tour_messages_held",
        run: () => {
            catchConsoleError(isConnectionLostRejected, "o_ai_assistant_tour_lost_logged");
            releaseRequest(true);
        },
    },
    {
        content: "Odoo says so, and the thread that its messages could not be loaded; open it again",
        trigger: 'body:has(.o_notification:contains("Connection lost")) .o_ai_assistant_app .o_ai_assistant_load_failed:contains("These messages could not be loaded.")',
    },
    {
        content: "Odoo says so, and the thread that its messages could not be loaded; open it again",
        trigger: '.o_ai_assistant_app .o_ai_assistant_conversation button:contains("Second question?")',
        run: "click",
    },
    {
        content: "Its messages are loaded again and show",
        trigger: '.o_ai_assistant_app .o_ai_assistant_question:contains("Second question?")',
        run: () => {
            const questions = shownQuestions(".o_ai_assistant_app");
            if (questions.join() !== "Second question?" || document.querySelector(".o_ai_assistant_load_failed")) {
                throw new Error(`The second conversation shows ${questions.join(", ")}.`);
            }
        },
    },
],
});

// The owner's conversation of the contact on screen, "Where is this company?".
registry.category("web_tour.tours").add("ai_assistant_panel_failed_load_tour", {
    steps: () => [
    {
        content: "Open the quick panel from the systray, its messages held",
        trigger: ".o_form_view",
    },
    {
        content: "Open the quick panel from the systray, its messages held",
        trigger: ".o_ai_assistant_systray a",
        run: (actions) => {
            releaseRequest = holdMethodCall("app_messages", "messages");
            actions.click();
        },
    },
    {
        content: "The connection is lost",
        trigger: "body.o_ai_assistant_tour_messages_held",
        run: () => {
            catchConsoleError(isConnectionLostRejected, "o_ai_assistant_tour_lost_logged");
            releaseRequest(true);
        },
    },
    {
        content: "Odoo says so; the panel stays, saying its messages could not be loaded",
        trigger: 'body.o_ai_assistant_tour_lost_logged:has(.o_notification:contains("Connection lost")) .o_ai_assistant_panel .o_ai_assistant_question_input',
    },
    {
        content: "Odoo says so; the panel stays, saying its messages could not be loaded",
        trigger: '.o_ai_assistant_panel .o_ai_assistant_load_failed:contains("These messages could not be loaded.")',
    },
],
});
