/** @odoo-module */

import { registry } from "@web/core/registry";

import { typeQuestion } from "@ai_assistant/../tests/tours/ai_assistant_mode_tour";

registry.category("web_tour.tours").add("ai_assistant_ask_ai_tour", {
    test: true,
    steps: () => [
    {
        content: "Open Ask AI from the chatter",
        trigger: ".o-mail-Chatter-askAi",
    },
    {
        content: "Write the question",
        trigger: ".modal-body textarea.o_ask_ai_question",
        run: typeQuestion("Who is the contact person of this company?", ".modal-footer .o_ask_ai_submit"),
    },
    {
        content: "Ask",
        trigger: "body.o_ai_assistant_tour_send_ready .modal-footer .o_ask_ai_submit:not([disabled])",
        // Within an open dialog a step looks inside it only, where the body is not.
        in_modal: false,
    },
    {
        content: "The question is a note in the chatter",
        trigger: '.o-mail-Message:contains("Who is the contact person of this company?")',
        run: () => {},
    },
],
});

registry.category("web_tour.tours").add("ai_assistant_ask_ai_hidden_tour", {
    test: true,
    steps: () => [
    {
        content: "The chatter of the assistants' own record offers no Ask AI",
        trigger: ".o-mail-Chatter-topbar:has(.o-mail-Chatter-logNote):not(:has(.o-mail-Chatter-askAi))",
        run: () => {},
    },
],
});
