import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import { describe, expect, setInputFiles, test } from "@odoo/hoot";
import { click, queryAll, queryAllTexts, queryOne, waitFor } from "@odoo/hoot-dom";
import { animationFrame } from "@odoo/hoot-mock";
import { Component, proxy, xml } from "@odoo/owl";
import { BusPlugin } from "@bus/services/bus_plugin";
import {
    contains,
    getService,
    makeServerError,
    MockServer,
    mockService,
    mountWithCleanup,
    onRpc,
    patchWithCleanup,
    serverState,
} from "@web/../tests/web_test_helpers";
import { useService } from "@web/core/utils/hooks";

import {
    APP_ANSWER_NOTIFICATION,
    AiAssistantThread,
} from "@ai_assistant/components/ai_assistant_thread/ai_assistant_thread";

defineMailModels();

const COMPOSER = ".o_ai_assistant_question_input";
const MODE = {
    key: "test_drafting",
    label: "Test drafting",
    intro: "",
    steps: [],
    examples: [],
    link: false,
    file_types: [".csv", ".pdf"],
    max_file_bytes: 100,
    report_tools: false,
    can_retry: true,
};
const INTRO_MODE = {
    ...MODE,
    intro: "Turn a parts file into a draft to review.",
    steps: ["Attach the parts file.", "Check the draft beside the chat."],
    examples: ["Draft the parts of this file", "The screw is M3, not M4"],
    link: { label: "How test drafting works", url: "/odoo/res.partner" },
};
const APP_LINES = [
    "Ask about your data or how Odoo works here.",
    "The AI Assistant reads with your access rights and changes nothing.",
];
const PARTS_CSV = "part,quantity\n";

async function attachFile(name, content) {
    await click(".o_ai_assistant_file_input");
    await setInputFiles([new File([content], name)]);
}

/** Answers app_ask, stepping the question with its mode and file, as a pending message of conversation 5. */
function serveAsk() {
    onRpc("ai.conversation", "app_ask", ({ args, kwargs }) => {
        expect.step({ question: args[0], mode: kwargs.mode, attachment: kwargs.attachment });
        const attachment = kwargs.attachment ? { id: 1, name: kwargs.attachment.name } : false;
        return {
            conversation: makeConversation(),
            message: makeMessage({ id: 2, question: args[0], answer_html: "", state: "pending", attachment }),
        };
    });
}

function makeMessage(values = {}) {
    return {
        id: 1,
        question: "Where is our office?",
        answer_html: "<p>In Brussels.</p>",
        state: "answered",
        is_refused: false,
        feedback: false,
        reports: [],
        reply_to: false,
        ...values,
    };
}

function makeConversation(values = {}) {
    return {
        id: 5,
        name: "Where is our office?",
        date_last: "2026-11-20 10:00:00",
        res_model: false,
        res_id: false,
        ...values,
    };
}

function serveMessages(messages, conversationId = 5) {
    onRpc("ai.conversation", "app_messages", ({ args }) => {
        expect(args).toEqual([[conversationId]]);
        return messages;
    });
}

function sendAnswer(conversationId, message) {
    MockServer.env["bus.bus"]._sendone(serverState.partnerId, APP_ANSWER_NOTIFICATION, {
        conversation_id: conversationId,
        exchange_id: message.id,
        message,
    });
}

function mountThread(props = {}) {
    return mountWithCleanup(AiAssistantThread, {
        props: { conversationId: 5, visit: 1, onAsked: () => {}, onOpenReport: () => {}, ...props },
    });
}

describe("on desktop", () => {
    describe.current.tags("desktop");

    test("a question failing where it was asked, its text edited in the composer meanwhile, is said not sent and kept on screen", async () => {
        expect.errors(1);
        serveMessages([]);
        const heldAsk = Promise.withResolvers();
        onRpc("ai.conversation", "app_ask", async () => {
            await heldAsk.promise;
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        mockService("notification", {
            add: (question, { title, sticky }) => expect.step(["notice", title.toString(), question, sticky]),
        });
        await mountThread({ conversationName: "Draft the order" });
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await contains(".o_ai_assistant_question_input").edit("Price it again.");
        heldAsk.resolve();
        await expect.waitForErrors(["The AI Assistant is away."]);
        expect.verifySteps([["notice", 'The question for "Draft the order" was not sent', "Price it.", true]]);
    });

    test("a question that failed, sent again but stopped or broken by its draft's save, is still said not sent as its thread goes", async () => {
        expect.errors(2);
        serveMessages([]);
        onRpc("ai.conversation", "app_ask", () => {
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        mockService("notification", {
            add: (question, { title, sticky }) => expect.step(["notice", title.toString(), question, sticky]),
        });
        let isSaved = true;
        class Host extends Component {
            static template = xml`
                <AiAssistantThread t-if="this.state.isShown" conversationId="5" visit="1"
                                   conversationName="'Draft the order'" onAsked="() => {}" onOpenReport="() => {}"
                                   beforeSend="this.beforeSend"/>`;
            static components = { AiAssistantThread };
            state = proxy({ isShown: true });
            beforeSend = () => {
                if (isSaved === null) {
                    throw new Error("The save broke.");
                }
                return isSaved;
            };
        }
        const host = await mountWithCleanup(Host);
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForErrors(["The AI Assistant is away."]);

        isSaved = false;
        await contains(".o_ai_assistant_send").click();
        await animationFrame();
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
        isSaved = null;
        await contains(".o_ai_assistant_send").click();
        await expect.waitForErrors(["The save broke."]);
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
        expect.verifySteps([]);
        host.state.isShown = false;
        await animationFrame();
        expect.verifySteps([["notice", 'The question for "Draft the order" was not sent', "Price it.", true]]);
    });

    test("a question stopped by its draft's save after its thread went is said not sent, even edited", async () => {
        serveMessages([]);
        mockService("notification", {
            add: (question, { title, sticky }) => expect.step(["notice", title.toString(), question, sticky]),
        });
        const heldSave = Promise.withResolvers();
        class Host extends Component {
            static template = xml`
                <AiAssistantThread t-if="this.state.isShown" conversationId="5" visit="1"
                                   conversationName="'Draft the order'" onAsked="() => {}" onOpenReport="() => {}"
                                   beforeSend="this.beforeSend"/>`;
            static components = { AiAssistantThread };
            state = proxy({ isShown: true });
            beforeSend = () => heldSave.promise;
        }
        const host = await mountWithCleanup(Host);
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await contains(".o_ai_assistant_question_input").edit("Price it again.");
        host.state.isShown = false;
        await animationFrame();
        expect(".o_ai_assistant_thread").toHaveCount(0);
        expect.verifySteps([]);
        heldSave.resolve(false);
        await animationFrame();
        expect.verifySteps([["notice", 'The question for "Draft the order" was not sent', "Price it.", true]]);
    });

    test("a question sent again from the composer, its thread going while the draft saves, is said not sent once", async () => {
        expect.errors(1);
        serveMessages([]);
        onRpc("ai.conversation", "app_ask", () => {
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        mockService("notification", {
            add: (question, { title, sticky }) => expect.step(["notice", title.toString(), question, sticky]),
        });
        // As in production: the mail test helpers leave a call of a destroyed component pending.
        patchWithCleanup(useService, {
            handleCallWhenDestroyed: () => Promise.reject(new Error("Component is destroyed")),
        });
        let heldSave = null;
        class Host extends Component {
            static template = xml`
                <AiAssistantThread t-if="this.state.isShown" conversationId="5" visit="1"
                                   conversationName="'Draft the order'" onAsked="() => {}" onOpenReport="() => {}"
                                   beforeSend="this.beforeSend"/>`;
            static components = { AiAssistantThread };
            state = proxy({ isShown: true });
            beforeSend = () => {
                if (!heldSave) {
                    return true;
                }
                expect.step("before send");
                return heldSave.promise;
            };
        }
        const host = await mountWithCleanup(Host);
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForErrors(["The AI Assistant is away."]);
        expect.verifySteps([]);

        heldSave = Promise.withResolvers();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["before send"]);
        host.state.isShown = false;
        await animationFrame();
        expect(".o_ai_assistant_thread").toHaveCount(0);
        heldSave.resolve(true);
        await animationFrame();
        // Odoo refuses the call of a thread that went: no error beside the notice.
        expect.verifySteps([["notice", 'The question for "Draft the order" was not sent', "Price it.", true]]);
    });

    test("a conversation shows its questions, their lines and their answers, oldest first", async () => {
        serveMessages([
            makeMessage(),
            makeMessage({ id: 2, question: "And the warehouse?\nIn which city?", answer_html: "<p>In Ghent.</p>" }),
        ]);
        await mountThread();
        expect(".o_ai_assistant_question").toHaveCount(2);
        expect(".o_ai_assistant_question:first").toHaveText("Where is our office?");
        expect(".o_ai_assistant_question:last").toHaveText(/And the warehouse\?\s+In which city\?/);
        expect(".o_ai_assistant_question:last br").toHaveCount(1);
        expect(queryAllTexts(".o_ai_assistant_answer_body")).toEqual(["In Brussels.", "In Ghent."]);
        expect(".o_ai_assistant_pending").toHaveCount(0);
    });

    test("a new chat offers an empty page and the composer, focused", async () => {
        await mountThread({ conversationId: false });
        expect(".o_ai_assistant_empty").toHaveCount(1);
        expect(COMPOSER).toBeFocused();
        expect(".o_ai_assistant_send").not.toBeEnabled();
    });

    test("Enter sends the question with its conversation and screen, Shift+Enter starts a new line", async () => {
        serveMessages([makeMessage()]);
        onRpc("ai.conversation", "app_ask", ({ args, kwargs }) => {
            expect.step({ args, conversation_id: kwargs.conversation_id, screen: kwargs.screen });
            return {
                conversation: makeConversation(),
                message: makeMessage({ id: 2, question: args[0], answer_html: "", state: "pending" }),
            };
        });
        await mountThread({ screen: { res_model: "res.partner", res_id: 3 } });
        await contains(COMPOSER).edit("Who is the contact person?");
        await contains(COMPOSER).press(["Shift", "Enter"]);
        await contains(COMPOSER).fill("Since when?");
        expect.verifySteps([]);

        await contains(COMPOSER).press("Enter");
        expect.verifySteps([
            {
                args: ["Who is the contact person?\nSince when?"],
                conversation_id: 5,
                screen: { res_model: "res.partner", res_id: 3 },
            },
        ]);
        await waitFor(".o_ai_assistant_pending");
        expect(".o_ai_assistant_question:last").toHaveText(/Who is the contact person\?\s+Since when\?/);
        expect(COMPOSER).toHaveValue("");
        expect(".o_ai_assistant_send").not.toBeEnabled();
    });

    test("the answer the bus carries replaces its pending question, and the composer takes the next", async () => {
        serveMessages([makeMessage({ answer_html: "", state: "pending" })]);
        await mountThread();
        expect(".o_ai_assistant_pending").toHaveCount(1);

        sendAnswer(5, makeMessage());
        await waitFor(".o_ai_assistant_answer_body:contains(In Brussels.)");
        expect(".o_ai_assistant_pending").toHaveCount(0);
        expect(".o_ai_assistant_question").toHaveCount(1);
        await contains(COMPOSER).edit("And the warehouse?");
        expect(".o_ai_assistant_send").toBeEnabled();
    });

    test("an answer to another conversation stays out of this one", async () => {
        serveMessages([makeMessage({ answer_html: "", state: "pending" })]);
        await mountThread();
        sendAnswer(6, makeMessage({ id: 9, answer_html: "<p>Another conversation's answer.</p>" }));
        sendAnswer(5, makeMessage());
        await waitFor(".o_ai_assistant_answer_body:contains(In Brussels.)");
        expect(".o_ai_assistant_question").toHaveCount(1);
        expect(".o_ai_assistant_answer_body:contains(Another conversation)").toHaveCount(0);
    });

    test("an answer that comes before its question's response is kept, in a new chat too", async () => {
        onRpc("ai.conversation", "app_ask", ({ args }) => {
            // The mock server sends its notifications after the response: the bus worker's hand-over
            // to the page is played here, while the response is still on its way.
            const answer = makeMessage({ id: 2, question: args[0], answer_html: "<p>Early answer.</p>" });
            getService(BusPlugin).handleMessage({
                data: {
                    type: "BUS:NOTIFICATION",
                    data: [
                        {
                            id: 1,
                            message: {
                                type: APP_ANSWER_NOTIFICATION,
                                payload: { conversation_id: 7, exchange_id: 2, message: answer },
                            },
                        },
                    ],
                },
            });
            return {
                conversation: makeConversation({ id: 7, name: args[0] }),
                message: { ...answer, answer_html: "", state: "pending" },
            };
        });
        await mountThread({ conversationId: false, onAsked: (conversation) => expect.step(conversation.id) });
        await contains(COMPOSER).edit("Which country is it in?");
        await contains(COMPOSER).press("Enter");
        expect.verifySteps([7]);
        await animationFrame();
        expect(".o_ai_assistant_answer_body").toHaveText("Early answer.");
        expect(".o_ai_assistant_pending").toHaveCount(0);
    });

    test("a new answer quotes the question it answers again, with its date", async () => {
        serveMessages([
            makeMessage({
                id: 2,
                answer_html: "<p>The right answer.</p>",
                reply_to: { id: 1, question: "Where is our office?", date: "2026-11-20 10:00:00" },
            }),
        ]);
        await mountThread();
        expect(".o_ai_assistant_reply_quote").toHaveCount(1);
        expect(".o_ai_assistant_reply_quote").toHaveText(/New answer to your question of .*Where is our office\?/);
        expect(".o_ai_assistant_question").toHaveCount(0);
    });

    test("rating an answer sends it and shows the choice", async () => {
        serveMessages([makeMessage()]);
        onRpc("ai.conversation", "app_feedback", ({ args }) => {
            expect.step(args);
            return makeMessage({ feedback: args[2] });
        });
        await mountThread();
        expect(".o_ai_assistant_rate_up .oi-filled").toHaveCount(0);
        await contains(".o_ai_assistant_rate_up").click();
        expect.verifySteps([[[5], 1, "up"]]);
        expect(".o_ai_assistant_rate_up .oi-filled").toHaveCount(1);
        expect(".o_ai_assistant_rate_down .oi-filled").toHaveCount(0);
    });

    test("a report card of an answer opens its report", async () => {
        serveMessages([makeMessage({ reports: [{ id: 3, name: "Partners by country" }] })]);
        await mountThread({ onOpenReport: (reportId) => expect.step(reportId) });
        expect(".o_ai_assistant_report_card").toHaveText(/Partners by country/);
        await contains(".o_ai_assistant_report_card_open").click();
        expect.verifySteps([3]);
    });
});

describe("in a mode, on desktop", () => {
    describe.current.tags("desktop");

    test("the app itself takes no file and names the AI Assistant in the composer", async () => {
        await mountThread({ conversationId: false });
        expect(".o_ai_assistant_attach, .o_ai_assistant_file_input").toHaveCount(0);
        expect(COMPOSER).toHaveAttribute("placeholder", "Ask the AI Assistant");
        expect(".o_ai_assistant_empty").toHaveText(/changes nothing/);
    });

    test("a mode without file types takes no file either", async () => {
        await mountThread({ conversationId: false, mode: { ...MODE, file_types: [] } });
        expect(".o_ai_assistant_attach").toHaveCount(0);
        expect(COMPOSER).toHaveAttribute("placeholder", "Ask Test drafting");
    });

    test("a question is sent with its mode and the file the mode reads, which it shows", async () => {
        serveMessages([makeMessage()]);
        serveAsk();
        await mountThread({ mode: MODE });
        expect(".o_ai_assistant_file_input").toHaveAttribute("accept", ".csv,.pdf");
        await attachFile("parts.csv", PARTS_CSV);
        await waitFor(".o_ai_assistant_file:contains(parts.csv)");

        await contains(COMPOSER).edit("Draft the parts.");
        await contains(COMPOSER).press("Enter");
        await expect.waitForSteps([
            {
                question: "Draft the parts.",
                mode: MODE.key,
                attachment: { name: "parts.csv", data: btoa(PARTS_CSV) },
            },
        ]);
        await waitFor(".o_ai_assistant_pending");
        expect(".o_ai_assistant_file").toHaveCount(0);
        expect(".o_ai_assistant_question:last .o_ai_assistant_question_file").toHaveText("parts.csv");
    });

    test("a question without a file is sent with its mode alone", async () => {
        serveMessages([makeMessage()]);
        serveAsk();
        await mountThread({ mode: MODE });
        await contains(COMPOSER).edit("Draft the parts.");
        await contains(COMPOSER).press("Enter");
        await expect.waitForSteps([{ question: "Draft the parts.", mode: MODE.key, attachment: undefined }]);
    });

    test("a file of a type or a size the mode refuses is refused before the question is sent", async () => {
        mockService("notification", {
            add(message, options) {
                expect.step([String(message), options.type]);
            },
        });
        await mountThread({ conversationId: false, mode: MODE });
        await attachFile("notes.txt", "Some notes.");
        await attachFile("parts.csv", "x".repeat(101));
        expect.verifySteps([
            [
                "The file notes.txt has a type that Test drafting does not read. Attach a file of type .csv, .pdf.",
                "danger",
            ],
            [
                "The file parts.csv is 101 Bytes, larger than the 100 Bytes that Test drafting takes. Attach a smaller file.",
                "danger",
            ],
        ]);
        expect(".o_ai_assistant_file").toHaveCount(0);

        await attachFile("PARTS.CSV", PARTS_CSV);
        await waitFor(".o_ai_assistant_file:contains(PARTS.CSV)");
        expect.verifySteps([]);
    });

    test("while a question is sent its file cannot be removed, and goes with it", async () => {
        serveAsk();
        const readAsDataURL = FileReader.prototype.readAsDataURL;
        let finishRead;
        patchWithCleanup(FileReader.prototype, {
            readAsDataURL(file) {
                finishRead = () => readAsDataURL.call(this, file);
            },
        });
        await mountThread({ conversationId: false, mode: MODE });
        await attachFile("parts.csv", PARTS_CSV);
        await contains(COMPOSER).edit("Draft the parts.");
        await contains(".o_ai_assistant_send").click();
        expect(".o_ai_assistant_send").not.toBeEnabled();
        expect(".o_ai_assistant_file_remove").not.toBeEnabled();

        finishRead();
        await expect.waitForSteps([
            {
                question: "Draft the parts.",
                mode: MODE.key,
                attachment: { name: "parts.csv", data: btoa(PARTS_CSV) },
            },
        ]);
    });

    test("a question that failed, sent again with a file, its thread going while the file is read, is said not sent once", async () => {
        expect.errors(1);
        serveMessages([]);
        onRpc("ai.conversation", "app_ask", () => {
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        mockService("notification", {
            add: (question, { title, sticky }) => expect.step(["notice", title.toString(), question, sticky]),
        });
        class Host extends Component {
            static template = xml`
                <AiAssistantThread t-if="this.state.isShown" conversationId="5" visit="1" mode="this.mode"
                                   conversationName="'Draft the order'" onAsked="() => {}" onOpenReport="() => {}"/>`;
            static components = { AiAssistantThread };
            state = proxy({ isShown: true });
            mode = MODE;
        }
        const host = await mountWithCleanup(Host);
        await contains(COMPOSER).edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForErrors(["The AI Assistant is away."]);
        expect.verifySteps([]);

        await attachFile("parts.csv", PARTS_CSV);
        await waitFor(".o_ai_assistant_file:contains(parts.csv)");
        const readAsDataURL = FileReader.prototype.readAsDataURL;
        let finishRead = null;
        patchWithCleanup(FileReader.prototype, {
            readAsDataURL(file) {
                expect.step("read held");
                finishRead = () => readAsDataURL.call(this, file);
            },
        });
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["read held"]);
        host.state.isShown = false;
        await animationFrame();
        expect(".o_ai_assistant_thread").toHaveCount(0);
        expect.verifySteps([]);
        finishRead();
        await expect.waitForSteps([["notice", 'The question for "Draft the order" was not sent', "Price it.", true]]);
        await animationFrame();
        expect.verifySteps([]);
    });

    test("a question whose file cannot be read once its thread went is said not sent, even edited", async () => {
        // The read rejects with its ProgressEvent, which Odoo's error service leaves alone: Hoot counts it.
        expect.errors(1);
        serveMessages([]);
        mockService("notification", {
            add: (question, { title, sticky }) => expect.step(["notice", title.toString(), question, sticky]),
        });
        class Host extends Component {
            static template = xml`
                <AiAssistantThread t-if="this.state.isShown" conversationId="5" visit="1" mode="this.mode"
                                   conversationName="'Draft the order'" onAsked="() => {}" onOpenReport="() => {}"/>`;
            static components = { AiAssistantThread };
            state = proxy({ isShown: true });
            mode = MODE;
        }
        const host = await mountWithCleanup(Host);
        await contains(COMPOSER).edit("Price it.");
        await attachFile("parts.csv", PARTS_CSV);
        await waitFor(".o_ai_assistant_file:contains(parts.csv)");
        let failRead = null;
        patchWithCleanup(FileReader.prototype, {
            readAsDataURL() {
                expect.step("read held");
                failRead = () => this.dispatchEvent(new ProgressEvent("error"));
            },
        });
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["read held"]);
        await contains(COMPOSER).edit("Price it again.");
        host.state.isShown = false;
        await animationFrame();
        expect(".o_ai_assistant_thread").toHaveCount(0);
        expect.verifySteps([]);
        failRead();
        await expect.waitForSteps([["notice", 'The question for "Draft the order" was not sent', "Price it.", true]]);
        await expect.waitForErrors(["[object ProgressEvent]"]);
    });

    test("Retry shows on an answer that may be retried only, and asks its question again", async () => {
        serveMessages([
            makeMessage({ state: "unavailable", answer_html: "<p>No answer.</p>", can_retry: false }),
            makeMessage({ id: 2, state: "unavailable", answer_html: "<p>No answer.</p>", can_retry: true }),
        ]);
        onRpc("ai.conversation", "app_retry", ({ args }) => {
            expect.step(["app_retry", ...args]);
            return {
                conversation: makeConversation(),
                message: makeMessage({ id: 3, answer_html: "", state: "pending" }),
            };
        });
        await mountThread({ mode: MODE, onAsked: (conversation) => expect.step(["onAsked", conversation.id]) });
        expect(".o_ai_assistant_retry").toHaveCount(1);
        expect(".o_ai_assistant_answer:eq(1) .o_ai_assistant_retry").toHaveCount(1);

        await contains(".o_ai_assistant_retry").click();
        expect.verifySteps([["app_retry", [5], 2], ["onAsked", 5]]);
        await waitFor(".o_ai_assistant_pending");
        expect(".o_ai_assistant_retry").toHaveCount(0);
        expect(".o_ai_assistant_question").toHaveCount(3);
    });

    test("a new chat in a mode with an intro shows its label, intro, steps, examples and link", async () => {
        await mountThread({ conversationId: false, mode: INTRO_MODE });
        expect(".o_ai_assistant_intro .o_ai_assistant_intro_label").toHaveText("Test drafting");
        expect(".o_ai_assistant_intro_text").toHaveText(INTRO_MODE.intro);
        expect(queryAllTexts("ol.o_ai_assistant_steps li")).toEqual(INTRO_MODE.steps);
        expect(".o_ai_assistant_try").toHaveText("Try:");
        expect(queryAllTexts("button.o_ai_assistant_example")).toEqual(INTRO_MODE.examples);
        expect(".o_ai_assistant_mode_link").toHaveText(/^How test drafting works\s+\(opens in a new tab\)$/);
        expect(".o_ai_assistant_mode_link").toHaveAttribute("href", "/odoo/res.partner");
        expect(".o_ai_assistant_mode_link").toHaveAttribute("target", "_blank");
        expect(".o_ai_assistant_mode_link").toHaveAttribute("rel", "noopener");
        expect(".o_ai_assistant_mode_link [data-icon=open_in_new]").toHaveCount(1);
        expect(".o_ai_assistant_empty [data-icon=forum], .o_ai_assistant_mode_name").toHaveCount(0);
        expect(".o_ai_assistant_thread").not.toHaveText(/how Odoo works/);
    });

    test("an intro reads right to screen readers: an h1, examples labelled by their own Try, a hint on the link", async () => {
        class Host extends Component {
            static template = xml`
                <AiAssistantThread conversationId="false" visit="1" mode="this.mode" onAsked="() => {}" onOpenReport="() => {}"/>
                <AiAssistantThread conversationId="false" visit="1" mode="this.mode" onAsked="() => {}" onOpenReport="() => {}"/>`;
            static components = { AiAssistantThread };
            mode = INTRO_MODE;
        }
        await mountWithCleanup(Host);
        const labelIds = queryAll(".o_ai_assistant_intro").map((intro) => {
            const group = queryOne(".o_ai_assistant_examples", { root: intro });
            const labelId = group.getAttribute("aria-labelledby");
            expect(group).toHaveAttribute("role", "group");
            expect(queryAll(".o_ai_assistant_example", { root: group })).toHaveLength(INTRO_MODE.examples.length);
            expect(`#${labelId}`).toHaveCount(1);
            expect(intro.querySelector(`#${labelId}`)).toHaveText("Try:");
            return labelId;
        });
        expect(labelIds).toHaveLength(2);
        expect(labelIds[0]).not.toBe(labelIds[1]);

        const label = queryOne(".o_ai_assistant_intro_label:first");
        expect(label.tagName).toBe("H1");
        expect(label).toHaveClass("h4");
        expect(".o_ai_assistant_mode_link:first .visually-hidden").toHaveText("(opens in a new tab)");
        expect(".o_ai_assistant_mode_link:first [data-icon=open_in_new]").toHaveAttribute("aria-hidden", "true");
        expect(".o_ai_assistant_messages:first").toHaveClass("position-relative");
    });

    test("an intro without steps, examples or a link shows the intro alone", async () => {
        await mountThread({ conversationId: false, mode: { ...INTRO_MODE, steps: [], examples: [], link: false } });
        expect(".o_ai_assistant_intro_text").toHaveText(INTRO_MODE.intro);
        expect(".o_ai_assistant_steps, .o_ai_assistant_try, .o_ai_assistant_example").toHaveCount(0);
        expect(".o_ai_assistant_mode_link").toHaveCount(0);
    });

    test("a new chat in a mode without an intro shows the icon and the mode's name only", async () => {
        await mountThread({ conversationId: false, mode: MODE });
        expect(".o_ai_assistant_empty [data-icon=forum]").toHaveCount(1);
        expect(".o_ai_assistant_empty .o_ai_assistant_mode_name").toHaveText("Test drafting");
        expect(".o_ai_assistant_empty").toHaveText("Test drafting");
        expect(".o_ai_assistant_intro, .o_ai_assistant_example").toHaveCount(0);
    });

    test("the app's own new chat keeps its two lines, and no mode's name or intro", async () => {
        await mountThread({ conversationId: false });
        expect(queryAllTexts(".o_ai_assistant_empty p")).toEqual(APP_LINES);
        expect(".o_ai_assistant_empty [data-icon=forum]").toHaveCount(1);
        expect(".o_ai_assistant_mode_name, .o_ai_assistant_intro, .o_ai_assistant_example").toHaveCount(0);
    });

    test("picking an example puts it in the composer, focused, and sends nothing", async () => {
        serveAsk();
        await mountThread({ conversationId: false, mode: INTRO_MODE });
        queryOne(COMPOSER).blur();
        expect(COMPOSER).not.toBeFocused();

        await contains(".o_ai_assistant_example:eq(1)").click();
        expect(COMPOSER).toHaveValue("The screw is M3, not M4");
        expect(COMPOSER).toBeFocused();
        expect(".o_ai_assistant_send").toBeEnabled();
        expect(".o_ai_assistant_intro").toHaveCount(1);
        expect(".o_ai_assistant_question").toHaveCount(0);
        expect.verifySteps([]);
    });
});

describe("on a phone", () => {
    describe.current.tags("mobile");

    test("a new chat leaves the composer unfocused, so no keyboard covers the page", async () => {
        await mountThread({ conversationId: false });
        expect(COMPOSER).toHaveCount(1);
        expect(COMPOSER).not.toBeFocused();
    });

    test("picking an example focuses the composer, which the new chat left unfocused, and sends nothing", async () => {
        serveAsk();
        await mountThread({ conversationId: false, mode: INTRO_MODE });
        expect(COMPOSER).not.toBeFocused();

        await contains(".o_ai_assistant_example:eq(0)").click();
        expect(COMPOSER).toHaveValue("Draft the parts of this file");
        expect(COMPOSER).toBeFocused();
        expect.verifySteps([]);
    });
});
