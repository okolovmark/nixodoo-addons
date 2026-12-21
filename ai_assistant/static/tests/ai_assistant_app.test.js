import { defineMailModels, openFormView, start } from "@mail/../tests/mail_test_helpers";
import { describe, expect, setInputFiles, test } from "@odoo/hoot";
import { click, press, queryAll, queryAllTexts, queryOne, waitFor, waitForNone } from "@odoo/hoot-dom";
import { advanceTime, animationFrame, mockTimeZone } from "@odoo/hoot-mock";
import { Component, xml } from "@odoo/owl";
import { BusPlugin } from "@bus/services/bus_plugin";
import {
    contains,
    defineModels,
    fields,
    getService,
    hideTab,
    makeServerError,
    MockServer,
    models,
    onRpc,
    patchWithCleanup,
    serverState,
} from "@web/../tests/web_test_helpers";
import { registry } from "@web/core/registry";
import { RelationalModel } from "@web/model/relational_model/relational_model";
import { FormController } from "@web/views/form/form_controller";

import { AiAssistantApp } from "@ai_assistant/components/ai_assistant_app/ai_assistant_app";
import { AiAssistantDraft } from "@ai_assistant/components/ai_assistant_draft/ai_assistant_draft";
import {
    APP_ANSWER_NOTIFICATION,
    APP_DRAFT_NOTIFICATION,
    AiAssistantThread,
} from "@ai_assistant/components/ai_assistant_thread/ai_assistant_thread";
import { REPORT_XLSX_ACTION } from "@ai_assistant/components/ai_report_view/ai_report_actions";

/** The record a mode's tools keep as a conversation's draft. */
class TestDraft extends models.Model {
    _name = "test.draft";

    name = fields.Char({ required: true });
    quantity = fields.Integer();
    deadline = fields.Datetime();
    line_ids = fields.One2many({ relation: "test.draft.line", relation_field: "draft_id" });
    tag_ids = fields.Many2many({ relation: "test.draft.tag" });

    _records = [
        { id: 1, name: "Draft Acme" },
        { id: 2, name: "Draft Beta" },
    ];
    _views = {
        form: /* xml */ `
            <form>
                <sheet>
                    <group><field name="name"/></group>
                </sheet>
            </form>`,
    };
}

class TestDraftLine extends models.Model {
    _name = "test.draft.line";

    name = fields.Char();
    draft_id = fields.Many2one({ relation: "test.draft" });
}

class TestDraftTag extends models.Model {
    _name = "test.draft.tag";

    name = fields.Char();

    _records = [{ id: 1, name: "Urgent" }];
}

defineMailModels();
defineModels({ TestDraft, TestDraftLine, TestDraftTag });

const CONVERSATIONS = [
    { id: 5, name: "Where is our office?", date_last: "2026-11-20 10:00:00" },
    { id: 6, name: "Chart our partners by country", date_last: "2026-11-19 10:00:00" },
].map((conversation) => ({ ...conversation, res_model: false, res_id: false }));

const MODES = {
    app: {
        key: false,
        label: "AI Assistant",
        file_types: [],
        max_file_bytes: 0,
        report_tools: true,
        can_retry: false,
    },
    test_drafting: {
        key: "test_drafting",
        label: "Test drafting",
        file_types: [".csv", ".pdf"],
        max_file_bytes: 100,
        report_tools: false,
        can_retry: true,
    },
};
/** The button's context fails to evaluate. The end of the cause's line is the browser's own wording, which changes
 * between Chrome versions ("which is undefined", "which is a undefined"). */
const BROKEN_CONTEXT_ERROR = new RegExp(
    "^EvalError: Can not evaluate python expression: \\(\\{'price_date': context_today\\(\\)\\.nope\\(\\)\\}\\)\n" +
        "Error: Function\\.prototype\\.apply was called on undefined, which is "
);
const MODE = "test_drafting";
const DRAFT_FIELD = ".o_ai_assistant_draft .o_field_widget[name=name] input";
const BANNER = ".o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_waiting";
const SHOW = `${BANNER} .o_ai_assistant_draft_show`;

function makeModeConversation(values = {}) {
    return {
        id: 8,
        name: "Draft the order",
        date_last: "2026-11-21 10:00:00",
        res_model: false,
        res_id: false,
        mode: MODE,
        draft: { model: "test.draft", id: 1, name: "Draft Acme" },
        ...values,
    };
}

function makeReport(values = {}) {
    return {
        id: 3,
        name: "Partners by country",
        owner_name: "Mitchell Admin",
        is_owner: true,
        data_date: "2026-11-20 10:00:00",
        is_stale: false,
        shared_count: 1,
        can_refresh: true,
        can_share: true,
        can_delete: true,
        ...values,
    };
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

/**
 * The server of the app: `conversations` and `reports` are what the lists read at each call, so a
 * test changes them to change the next answer. A mode lists its own conversations only.
 */
function serveApp({ conversations = CONVERSATIONS, reports = [], modes = MODES } = {}) {
    const server = { conversations: [...conversations], reports: [...reports] };
    onRpc("ai.conversation", "app_mode", ({ kwargs }) => modes[kwargs.mode || "app"]);
    onRpc("ai.conversation", "app_conversations", ({ kwargs }) => {
        expect.step(["app_conversations", kwargs.conversation_id]);
        return server.conversations.filter(({ mode = false }) => mode === (kwargs.mode || false));
    });
    onRpc("ai.report", "app_reports", () => {
        expect.step("app_reports");
        return server.reports;
    });
    onRpc("ai.conversation", "app_messages", ({ args }) => {
        expect.step(["app_messages", args[0][0]]);
        return [makeMessage({ id: args[0][0] * 10, question: `Question of ${args[0][0]}` })];
    });
    onRpc("ai.report", "app_report", ({ args }) => {
        const report = server.reports.find(({ id }) => id === args[0][0]);
        return {
            ...report,
            conclusions_date: "2026-11-19 10:00:00",
            shared_user_names: report.is_owner ? ["Marc Demo"] : [],
            frame_html: "<html><body><p>The frame.</p></body></html>",
        };
    });
    return server;
}

async function openApp(params = {}) {
    await start();
    await getService("action").doAction({ type: "ir.actions.client", tag: "ai_assistant.app", params });
    await waitFor(".o_ai_assistant_app");
}

function sidebarConversations() {
    return queryAllTexts(".o_ai_assistant_conversation_open .text-truncate");
}

function openSidebarConversation(index) {
    return contains(`.o_ai_assistant_conversation:eq(${index}) .o_ai_assistant_conversation_open`).click();
}

function sendAnswer(conversationId, message) {
    MockServer.env["bus.bus"]._sendone(serverState.partnerId, APP_ANSWER_NOTIFICATION, {
        conversation_id: conversationId,
        exchange_id: message.id,
        message,
    });
}

function sendDraft(conversationId, draftId) {
    const [draft] = MockServer.env["test.draft"].browse(draftId);
    MockServer.env["bus.bus"]._sendone(serverState.partnerId, APP_DRAFT_NOTIFICATION, {
        conversation_id: conversationId,
        draft: { model: "test.draft", id: draft.id, name: draft.name },
    });
}

/** From now on, step "draft delivered" as the bus delivers each draft, after the app has taken it. */
function stepDraftDeliveries() {
    getService(BusPlugin).subscribe(APP_DRAFT_NOTIFICATION, () => expect.step("draft delivered"));
}

/** Holds back the messages of the conversation until the returned deferred is resolved. */
function holdMessages(conversationId) {
    const heldMessages = Promise.withResolvers();
    onRpc("ai.conversation", "app_messages", async ({ args, parent }) => {
        if (args[0][0] === conversationId) {
            await heldMessages.promise;
        }
        return parent();
    });
    return heldMessages;
}

/** Steps each web_save of a draft with its values; the returned hold() holds the next one and returns its release. */
function serveDraftSaves() {
    let held = null;
    onRpc("test.draft", "web_save", async ({ args }) => {
        expect.step(["web_save", args[1]]);
        const call = held;
        held = null;
        await call?.promise;
    });
    return () => {
        held = Promise.withResolvers();
        return held.resolve;
    };
}

/** The returned hold(id) holds the next web_read of the draft `id`, stepped once it comes, and returns its release. */
function holdDraftReads() {
    let held = null;
    onRpc("test.draft", "web_read", async ({ args }) => {
        const call = held;
        if (call?.id === args[0][0]) {
            held = null;
            expect.step("web_read");
            await call.promise;
        }
    });
    return (id) => {
        held = { id, ...Promise.withResolvers() };
        return held.resolve;
    };
}

/** From now on, step each web_read of a draft with its ids. */
function stepDraftReads() {
    onRpc("test.draft", "web_read", ({ args }) => expect.step(["web_read", args[0]]));
}

function serveModeAsk() {
    onRpc("ai.conversation", "app_ask", ({ args, kwargs }) => {
        expect.step(["app_ask", args[0], kwargs.attachment?.name]);
        return {
            conversation: makeModeConversation(),
            message: makeMessage({ id: 90, question: args[0], answer_html: false, state: "pending" }),
        };
    });
}

describe("on desktop", () => {
    describe.current.tags("desktop");

    test("the app is the client action of its tag", () => {
        expect(registry.category("actions").get("ai_assistant.app")).toBe(AiAssistantApp);
    });

    test("opened on a conversation, the app lists them all, shows that one and names itself in the breadcrumb", async () => {
        serveApp();
        await openApp({ conversation_id: 6 });
        expect.verifySteps([["app_conversations", 6], "app_reports", ["app_messages", 6]]);
        expect(sidebarConversations()).toEqual(["Where is our office?", "Chart our partners by country"]);
        expect(".o_ai_assistant_conversation.active").toHaveText(/Chart our partners by country/);
        expect(".o_ai_assistant_title").toHaveText("Chart our partners by country");
        expect(".o_ai_assistant_question").toHaveText("Question of 6");
        expect(".o_last_breadcrumb_item").toHaveText("AI Assistant");
    });

    test("a link to a deleted conversation opens the list and a new chat, with no error", async () => {
        serveApp();
        await openApp({ conversation_id: 99 });
        expect.verifySteps([["app_conversations", 99], "app_reports"]);
        expect(".o_ai_assistant_conversation.active").toHaveCount(0);
        expect(".o_ai_assistant_empty").toHaveCount(1);
        expect(".o_ai_assistant_title").toHaveText("New chat");
    });

    test("the first question of a new chat lists its conversation and opens it", async () => {
        const server = serveApp();
        onRpc("ai.conversation", "app_ask", ({ args, kwargs }) => {
            expect.step(["app_ask", kwargs.conversation_id]);
            server.conversations.unshift({ ...CONVERSATIONS[0], id: 7, name: args[0] });
            return {
                conversation: server.conversations[0],
                message: makeMessage({ id: 70, question: args[0], answer_html: "", state: "pending" }),
            };
        });
        await openApp();
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        await contains(".o_ai_assistant_new_chat").click();
        await contains(".o_ai_assistant_question_input").edit("How many contacts do we have?");
        await contains(".o_ai_assistant_question_input").press("Enter");
        await waitFor(".o_ai_assistant_conversation.active:contains(How many contacts do we have?)");
        expect.verifySteps([["app_ask", false], ["app_conversations", 7], ["app_messages", 7]]);
        expect(".o_ai_assistant_title").toHaveText("How many contacts do we have?");
    });

    test("deleting a conversation asks first, then deletes it and leaves its chat", async () => {
        const server = serveApp();
        onRpc("ai.conversation", "unlink", ({ args }) => {
            expect.step(["unlink", args[0]]);
            server.conversations = server.conversations.filter(({ id }) => !args[0].includes(id));
            return true;
        });
        await openApp({ conversation_id: 5 });
        expect.verifySteps([["app_conversations", 5], "app_reports", ["app_messages", 5]]);
        await contains(".o_ai_assistant_conversation.active .o_ai_assistant_delete").click();
        expect(".modal").toHaveText(/Its questions and answers are deleted for good/);
        expect.verifySteps([]);
        await contains(".modal-footer .btn-primary").click();
        await animationFrame();
        expect.verifySteps([["unlink", [5]], ["app_conversations", false]]);
        expect(sidebarConversations()).toEqual(["Chart our partners by country"]);
        expect(".o_ai_assistant_empty").toHaveCount(1);
    });

    test("a conversation whose messages failed to load says so, and loads them again when opened again", async () => {
        expect.errors(1);
        serveApp();
        let isConnectionLost = false;
        onRpc("/web/dataset/call_kw/ai.conversation/app_messages", () => {
            if (isConnectionLost) {
                isConnectionLost = false;
                expect.step("connection lost");
                return new Response("", { status: 502 });
            }
        });
        await openApp();
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        isConnectionLost = true;
        await openSidebarConversation(0);
        await expect.waitForErrors([
            `Connection to "/web/dataset/call_kw/ai.conversation/app_messages" couldn't be established or was interrupted`,
        ]);
        expect.verifySteps(["connection lost"]);
        await waitFor(".o_ai_assistant_load_failed");
        expect(".o_ai_assistant_load_failed").toHaveText("These messages could not be loaded.");
        expect(".o_ai_assistant_question").toHaveCount(0);
        // Odoo is offline until its check of the connection, 2 seconds on, succeeds.
        await advanceTime(3000);
        await animationFrame();

        await openSidebarConversation(0);
        await waitFor(".o_ai_assistant_question:contains(Question of 5)");
        expect.verifySteps([["app_messages", 5]]);
        expect(".o_ai_assistant_load_failed").toHaveCount(0);
    });

    test("a conversation opened while another still loads keeps its messages when the other answers last", async () => {
        serveApp();
        const heldMessages = holdMessages(5);
        await openApp();
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        await openSidebarConversation(0);
        await openSidebarConversation(1);
        await waitFor(".o_ai_assistant_question:contains(Question of 6)");

        heldMessages.resolve();
        await expect.waitForSteps([["app_messages", 6], ["app_messages", 5]]);
        await animationFrame();
        expect(".o_ai_assistant_question").toHaveText("Question of 6");
        expect(".o_ai_assistant_title").toHaveText("Chart our partners by country");
    });

    test("a conversation still loading is fetched once, however often the app renders meanwhile", async () => {
        serveApp();
        const heldMessages = holdMessages(5);
        await openApp();
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        await openSidebarConversation(0);
        sendAnswer(6, makeMessage({ id: 61, answer_html: "<p>In Belgium.</p>" }));
        await expect.waitForSteps([["app_conversations", 5], "app_reports"]);
        await animationFrame();

        heldMessages.resolve();
        await waitFor(".o_ai_assistant_question:contains(Question of 5)");
        expect.verifySteps([["app_messages", 5]]);
    });

    test("an answer over the bus reloads the lists, unless its asker was refused", async () => {
        serveApp();
        await openApp({ conversation_id: 6 });
        expect.verifySteps([["app_conversations", 6], "app_reports", ["app_messages", 6]]);
        sendAnswer(6, makeMessage({ id: 60, answer_html: "<p>You no longer have access.</p>", is_refused: true }));
        await waitFor(".o_ai_assistant_answer_body:contains(You no longer have access.)");
        await animationFrame();
        expect.verifySteps([]);

        sendAnswer(6, makeMessage({ id: 61, answer_html: "<p>In Belgium.</p>" }));
        await waitFor(".o_ai_assistant_answer_body:contains(In Belgium.)");
        await expect.waitForSteps([["app_conversations", 6], "app_reports"]);
    });

    test("after leaving the app, an answer over the bus reaches neither the app nor its conversation", async () => {
        serveApp();
        // A destroyed component's orm call never reaches the server: only these spies show a listener left behind.
        patchWithCleanup(AiAssistantApp.prototype, {
            loadConversations() {
                expect.step("loadConversations");
                return super.loadConversations();
            },
        });
        patchWithCleanup(AiAssistantThread.prototype, {
            onAnswer(payload) {
                expect.step(["onAnswer", payload.conversation_id]);
                return super.onAnswer(payload);
            },
        });
        await openApp({ conversation_id: 6 });
        expect.verifySteps(["loadConversations", ["app_conversations", 6], "app_reports", ["app_messages", 6]]);
        await openFormView("res.partner", serverState.partnerId);
        await waitFor(".o_form_view");
        expect(".o_ai_assistant_app").toHaveCount(0);

        getService(BusPlugin).subscribe(APP_ANSWER_NOTIFICATION, () => expect.step("notified"));
        sendAnswer(6, makeMessage({ id: 61, answer_html: "<p>In Belgium.</p>" }));
        await expect.waitForSteps(["notified"]);
        await animationFrame();
        expect.verifySteps([]);
    });

    test("My reports lists the reports with who shares them", async () => {
        serveApp({
            reports: [makeReport(), makeReport({ id: 4, name: "Sales by month", is_owner: false, shared_count: 0 })],
        });
        await openApp();
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        await contains(".o_ai_assistant_reports").click();
        expect(".o_ai_assistant_reports").toHaveClass("active");
        expect(".o_ai_assistant_title").toHaveText("My reports");
        expect(queryAllTexts(".o_ai_assistant_report_open .fw-bold")).toEqual([
            "Partners by country",
            "Sales by month",
        ]);
        expect(".o_ai_assistant_report:eq(0)").toHaveText(/Shared with 1/);
        expect(".o_ai_assistant_report:eq(1)").toHaveText(/Shared by Mitchell Admin/);

        await contains(".o_ai_assistant_report:eq(1) .o_ai_assistant_report_open").click();
        await waitFor(".o_ai_report_frame");
        expect(".o_ai_assistant_title").toHaveText("Sales by month");
        await contains(".o_ai_assistant_back").click();
        expect(".o_ai_assistant_report").toHaveCount(2);
    });

    test("My reports says how to get one when there is none", async () => {
        serveApp();
        await openApp();
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        await contains(".o_ai_assistant_reports").click();
        expect(".o_ai_assistant_reports_empty").toHaveText(/No AI reports yet/);
    });

    test("a report opens in its sandboxed frame with the owner's actions", async () => {
        serveApp({ reports: [makeReport({ is_stale: true })] });
        await openApp({ report_id: 3 });
        await waitFor(".o_ai_assistant_title:contains(Partners by country)");
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        const frame = queryOne(".o_ai_report_frame");
        expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
        expect(frame.getAttribute("srcdoc")).toInclude("The frame.");
        expect(".o_ai_report_dates").toHaveText(/Shared with Marc Demo/);
        expect(".o_ai_report_stale").toHaveText(/The conclusions were written on the data of/);
        for (const button of ["refresh", "share", "export", "delete"]) {
            expect(`.o_ai_report_${button}`).toHaveCount(1);
        }
    });

    test("a report shared with the employee offers its export alone", async () => {
        serveApp({
            reports: [makeReport({ is_owner: false, can_refresh: false, can_share: false, can_delete: false })],
        });
        await openApp({ report_id: 3 });
        await waitFor(".o_ai_report_frame");
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        expect(".o_ai_report_dates").toHaveText(/Shared by Mitchell Admin/);
        expect(".o_ai_report_export").toHaveCount(1);
        expect(".o_ai_report_refresh, .o_ai_report_share, .o_ai_report_delete").toHaveCount(0);
    });

    test("a report's refresh, share and export call the server, and its deletion asks first", async () => {
        const server = serveApp({ reports: [makeReport()] });
        onRpc("ai.report", "action_refresh", ({ args }) => {
            expect.step(["action_refresh", args[0]]);
            return { ...makeReport({ data_date: "2026-11-21 10:00:00" }), shared_user_names: [], frame_html: "" };
        });
        onRpc("ai.report", "action_share", ({ args }) => {
            expect.step(["action_share", args[0]]);
            return { type: "ir.actions.act_window_close" };
        });
        onRpc("ai.report", "unlink", ({ args }) => {
            expect.step(["unlink", args[0]]);
            server.reports = [];
            return true;
        });
        onRpc("/web/action/load", async (request) => {
            const { params } = await request.json();
            expect.step(["load", params.action_id, params.context.active_model, params.context.active_ids]);
            return { type: "ir.actions.act_window_close" };
        });
        await openApp({ report_id: 3 });
        await waitFor(".o_ai_report_frame");
        expect.verifySteps([["app_conversations", false], "app_reports"]);

        await contains(".o_ai_report_refresh").click();
        await waitFor(".o_notification:contains(The report's data is refreshed.)");
        await contains(".o_ai_report_share").click();
        await contains(".o_ai_report_export").click();
        await expect.waitForSteps([
            ["action_refresh", [3]],
            "app_reports",
            ["action_share", [3]],
            "app_reports",
            ["load", REPORT_XLSX_ACTION, "ai.report", [3]],
        ]);

        await contains(".o_ai_report_delete").click();
        expect(".modal").toHaveText(/Delete the report Partners by country\?/);
        await contains(".modal-footer .btn-primary").click();
        await waitFor(".o_ai_assistant_reports_empty");
        expect.verifySteps([["unlink", [3]], "app_reports"]);
        expect(".o_ai_assistant_title").toHaveText("My reports");
    });
});

describe("in a mode, on desktop", () => {
    describe.current.tags("desktop");

    test("the app lists the mode's conversations only, under its label, and without the report tools no My reports; one without a draft has no pane", async () => {
        serveApp({ conversations: [...CONVERSATIONS, makeModeConversation({ draft: false })] });
        onRpc("ai.conversation", "app_mode", ({ kwargs }) => {
            expect.step(["app_mode", kwargs.mode]);
        });
        await openApp({ mode: MODE });
        expect.verifySteps([["app_mode", MODE], ["app_conversations", false]]);
        expect(sidebarConversations()).toEqual(["Draft the order"]);
        expect(".o_last_breadcrumb_item").toHaveText("Test drafting");
        expect(".o_ai_assistant_reports").toHaveCount(0);
        expect(".o_ai_assistant_question_input").toHaveAttribute("placeholder", "Ask Test drafting");
        expect(".o_ai_assistant_empty").not.toHaveText(/changes nothing/);

        await openSidebarConversation(0);
        await waitFor(".o_ai_assistant_question:contains(Question of 8)");
        expect.verifySteps([["app_messages", 8]]);
        expect(".o_ai_assistant_draft").toHaveCount(0);
    });

    test("a mode with the report tools lists My reports", async () => {
        serveApp({ modes: { ...MODES, [MODE]: { ...MODES[MODE], report_tools: true } } });
        await openApp({ mode: MODE });
        expect.verifySteps([["app_conversations", false], "app_reports"]);
        expect(".o_ai_assistant_reports").toHaveCount(1);
    });

    test("the open conversation's draft shows beside its thread, and a draft the tools set replaces it", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
        expect(".o_ai_assistant_thread .o_ai_assistant_question").toHaveText("Question of 8");
        expect(".o_ai_assistant_draft_toggle").not.toBeVisible();
        expect(".o_ai_assistant_draft .o_breadcrumb").toHaveCount(0);
        expect(".o_last_breadcrumb_item").toHaveText("Test drafting");

        sendDraft(8, 2);
        await waitFor(`${DRAFT_FIELD}:value(Draft Beta)`);
        expect(".o_last_breadcrumb_item").toHaveText("Test drafting");
    });

    test("a draft the tools set for a conversation without one opens the pane", async () => {
        serveApp({ conversations: [makeModeConversation({ draft: false })] });
        await openApp({ mode: MODE, conversation_id: 8 });
        expect(".o_ai_assistant_draft").toHaveCount(0);

        sendDraft(9, 2);
        await animationFrame();
        expect(".o_ai_assistant_draft").toHaveCount(0);
        sendDraft(8, 2);
        await waitFor(`${DRAFT_FIELD}:value(Draft Beta)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
    });

    test("an answer of the open conversation loads its draft again, as the tools left it", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        MockServer.env["test.draft"].write([1], { name: "Draft Acme, priced" });
        sendAnswer(8, makeMessage({ id: 81, answer_html: "<p>Priced.</p>" }));
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme, priced)`);
        expect.verifySteps([["app_conversations", 8]]);
    });

    test("the draft's changes are saved before the app shows another conversation and its draft", async () => {
        serveApp({
            conversations: [
                makeModeConversation(),
                makeModeConversation({
                    id: 9,
                    name: "Draft the invoice",
                    draft: { model: "test.draft", id: 2, name: "Draft Beta" },
                }),
            ],
        });
        onRpc("test.draft", "web_save", ({ args }) => {
            expect.step(["web_save", args[0], args[1]]);
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await openSidebarConversation(1);
        await waitFor(".o_ai_assistant_title:contains(Draft the invoice)");
        await waitFor(`${DRAFT_FIELD}:value(Draft Beta)`);
        expect.verifySteps([["web_save", [1], { name: "Draft Acme Edited" }], ["app_messages", 9]]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("a question sent before the employee opens another conversation leaves them there, with what they type in its draft, and lists the one asked", async () => {
        serveApp({
            conversations: [
                makeModeConversation(),
                makeModeConversation({
                    id: 9,
                    name: "Draft the invoice",
                    draft: { model: "test.draft", id: 2, name: "Draft Beta" },
                }),
            ],
        });
        const heldAsk = Promise.withResolvers();
        onRpc("ai.conversation", "app_ask", async ({ args, kwargs }) => {
            expect.step(["app_ask", kwargs.conversation_id]);
            await heldAsk.promise;
            return {
                conversation: makeModeConversation(),
                message: makeMessage({ id: 90, question: args[0], answer_html: false, state: "pending" }),
            };
        });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[0], args[1]]));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["app_ask", 8]]);
        await openSidebarConversation(1);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        await contains(DRAFT_FIELD).edit("Draft Beta Edited", { confirm: false });
        expect.verifySteps([["app_messages", 9]]);

        heldAsk.resolve();
        await expect.waitForSteps([["app_conversations", 9]]);
        await animationFrame();
        expect(".o_ai_assistant_title").toHaveText("Draft the invoice");
        expect(sidebarConversations()).toEqual(["Draft the order", "Draft the invoice"]);
        expect(queryAllTexts(".o_ai_assistant_question")).toEqual(["Question of 9"]);
        expect(DRAFT_FIELD).toHaveValue("Draft Beta Edited");

        await openSidebarConversation(0);
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["web_save", [2], { name: "Draft Beta Edited" }], ["app_messages", 8]]);
    });

    test("the first question of a new chat, sent before the employee opens another conversation, leaves them there, with what they type in its draft, and lists the new one", async () => {
        const server = serveApp({
            conversations: [
                makeModeConversation({
                    id: 9,
                    name: "Draft the invoice",
                    draft: { model: "test.draft", id: 2, name: "Draft Beta" },
                }),
            ],
        });
        const heldAsk = Promise.withResolvers();
        onRpc("ai.conversation", "app_ask", async ({ args, kwargs }) => {
            expect.step(["app_ask", kwargs.conversation_id]);
            await heldAsk.promise;
            const conversation = makeModeConversation({ id: 7, name: args[0], draft: false });
            server.conversations.unshift(conversation);
            return {
                conversation,
                message: makeMessage({ id: 70, question: args[0], answer_html: false, state: "pending" }),
            };
        });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[0], args[1]]));
        await openApp({ mode: MODE });
        expect.verifySteps([["app_conversations", false]]);

        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["app_ask", false]]);
        await openSidebarConversation(0);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        await contains(DRAFT_FIELD).edit("Draft Beta Edited", { confirm: false });
        expect.verifySteps([["app_messages", 9]]);

        heldAsk.resolve();
        await expect.waitForSteps([["app_conversations", 9]]);
        await animationFrame();
        expect(".o_ai_assistant_title").toHaveText("Draft the invoice");
        expect(sidebarConversations()).toEqual(["Price it.", "Draft the invoice"]);
        expect(queryAllTexts(".o_ai_assistant_question")).toEqual(["Question of 9"]);
        expect(DRAFT_FIELD).toHaveValue("Draft Beta Edited");

        await openSidebarConversation(0);
        await waitFor(".o_ai_assistant_title:contains(Price it.)");
        expect.verifySteps([["web_save", [2], { name: "Draft Beta Edited" }], ["app_messages", 7]]);
    });

    test("the first question of a new chat, sent before the employee opens another conversation and then a new chat, leaves that new chat empty, and the question asked there starts its own conversation", async () => {
        const server = serveApp({
            conversations: [
                makeModeConversation({
                    id: 9,
                    name: "Draft the invoice",
                    draft: { model: "test.draft", id: 2, name: "Draft Beta" },
                }),
            ],
        });
        const heldAsk = Promise.withResolvers();
        const newIds = [7, 10];
        onRpc("ai.conversation", "app_ask", async ({ args, kwargs }) => {
            expect.step(["app_ask", args[0], kwargs.conversation_id]);
            if (args[0] === "Price it.") {
                await heldAsk.promise;
            }
            const conversation = makeModeConversation({ id: newIds.shift(), name: args[0], draft: false });
            server.conversations.unshift(conversation);
            return {
                conversation,
                message: makeMessage({
                    id: conversation.id * 10,
                    question: args[0],
                    answer_html: false,
                    state: "pending",
                }),
            };
        });
        await openApp({ mode: MODE });
        expect.verifySteps([["app_conversations", false]]);

        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["app_ask", "Price it.", false]]);
        await openSidebarConversation(0);
        await waitFor(`${DRAFT_FIELD}:value(Draft Beta)`);
        await contains(".o_ai_assistant_new_chat").click();
        await waitFor(".o_ai_assistant_title:contains(New chat)");
        expect.verifySteps([["app_messages", 9]]);

        heldAsk.resolve();
        await expect.waitForSteps([["app_conversations", false]]);
        await animationFrame();
        expect(".o_ai_assistant_title").toHaveText("New chat");
        expect(".o_ai_assistant_conversation.active").toHaveCount(0);
        expect(".o_ai_assistant_question").toHaveCount(0);
        expect(sidebarConversations()).toEqual(["Price it.", "Draft the invoice"]);

        await contains(".o_ai_assistant_question_input").edit("Ship it.");
        await contains(".o_ai_assistant_send").click();
        await waitFor(".o_ai_assistant_conversation.active:contains(Ship it.)");
        expect.verifySteps([["app_ask", "Ship it.", false], ["app_conversations", 10], ["app_messages", 10]]);
        expect(queryAllTexts(".o_ai_assistant_question")).toEqual(["Question of 10"]);
    });

    test("a question or a retry failing once the employee left or leaves its chat is said not sent with its text, naming the conversation it was for, and stays in the composer", async () => {
        expect.errors(7);
        const server = serveApp({
            conversations: [
                makeModeConversation({ draft: false }),
                makeModeConversation({ id: 9, name: "Draft the invoice", draft: false }),
            ],
        });
        onRpc("ai.conversation", "unlink", ({ args }) => {
            expect.step(["unlink", args[0]]);
            server.conversations = server.conversations.filter(({ id }) => !args[0].includes(id));
            return true;
        });
        const unanswered = { id: 80, answer_html: "<p>No model answered.</p>", state: "unavailable", can_retry: true };
        let heldMessages = null;
        onRpc("ai.conversation", "app_messages", async ({ args, parent }) => {
            if (args[0][0] === 9 && heldMessages) {
                expect.step("app_messages held");
                await heldMessages.promise;
                heldMessages = null;
            }
            return args[0][0] === 8 ? [makeMessage(unanswered)] : parent();
        });
        let held = null;
        let isConnectionLost = false;
        onRpc("/web/dataset/call_kw/ai.conversation/app_ask", async () => {
            if (isConnectionLost) {
                isConnectionLost = false;
                expect.step("app_ask");
                const call = held;
                held = null;
                await call?.promise;
                return new Response("", { status: 502 });
            }
        });
        const refuse = async (method) => {
            expect.step(method);
            const call = held;
            held = null;
            await call?.promise;
            throw makeServerError({ message: "The AI Assistant is away." });
        };
        onRpc("ai.conversation", "app_ask", () => refuse("app_ask"));
        onRpc("ai.conversation", "app_retry", () => refuse("app_retry"));
        const hold = () => {
            held = Promise.withResolvers();
            return held.resolve;
        };
        /** Check the app's warning reads `text`, its title and the question it was for (none without), close it. */
        const checkNotice = async (text) => {
            const notices = queryAllTexts(".o_notification_content").filter((notice) =>
                notice.startsWith("The question for")
            );
            expect(notices).toEqual(text ? [text] : []);
            for (const close of queryAll(".o_notification_close")) {
                await click(close);
            }
            await animationFrame();
        };
        /** Wait for Odoo's dialog of the failure, check the app's warning reads `text`, close both. */
        const checkFailure = async (text) => {
            await expect.waitForErrors(["The AI Assistant is away."]);
            await waitFor(".o_error_dialog:contains(The AI Assistant is away.)");
            await contains(".modal-footer .btn-primary").click();
            await checkNotice(text);
        };
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(".o_ai_assistant_retry:enabled");
        expect.verifySteps([["app_conversations", 8]]);

        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await checkFailure(false);

        let release = hold();
        await contains(".o_ai_assistant_retry").click();
        await expect.waitForSteps(["app_retry"]);
        await openSidebarConversation(1);
        await waitFor(".o_ai_assistant_question:contains(Question of 9)");
        expect.verifySteps([["app_messages", 9]]);
        release();
        await checkFailure('The question for "Draft the order" was not sent. Where is our office?');
        expect(".o_ai_assistant_title").toHaveText("Draft the invoice");
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");

        release = hold();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(".o_ai_assistant_new_chat").click();
        await waitFor(".o_ai_assistant_title:contains(New chat)");
        release();
        await checkFailure('The question for "Draft the invoice" was not sent. Price it.');
        expect(".o_ai_assistant_title").toHaveText("New chat");
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");

        release = hold();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await openSidebarConversation(0);
        await waitFor(".o_ai_assistant_retry");
        release();
        await checkFailure("The question for a new chat was not sent. Price it.");
        expect(".o_ai_assistant_title").toHaveText("Draft the order");
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");

        // The question fails while the next conversation's messages still load.
        release = hold();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        heldMessages = Promise.withResolvers();
        await openSidebarConversation(1);
        await expect.waitForSteps(["app_messages held"]);
        release();
        await checkFailure('The question for "Draft the order" was not sent. Price it.');
        heldMessages.resolve();
        await waitFor(".o_ai_assistant_question:contains(Question of 9)");
        expect.verifySteps([["app_messages", 9]]);
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");

        // The connection is lost: the server may have the question.
        release = hold();
        isConnectionLost = true;
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(".o_ai_assistant_new_chat").click();
        await waitFor(".o_ai_assistant_title:contains(New chat)");
        release();
        await expect.waitForErrors([
            `Connection to "/web/dataset/call_kw/ai.conversation/app_ask" couldn't be established or was interrupted`,
        ]);
        await waitFor(".o_notification_content:contains(may not have been sent)");
        await checkNotice('The question for "Draft the invoice" may not have been sent. Price it.');
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
        // Odoo is offline until its check of the connection, 2 seconds on, succeeds.
        await advanceTime(3000);
        await animationFrame();

        // The conversation it was asked in is deleted meanwhile.
        await openSidebarConversation(0);
        await waitFor(".o_ai_assistant_retry");
        release = hold();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(".o_ai_assistant_conversation.active .o_ai_assistant_delete").click();
        await contains(".modal-footer .btn-primary").click();
        await waitFor(".o_ai_assistant_title:contains(New chat)");
        await expect.waitForSteps([["unlink", [8]], ["app_conversations", false]]);
        release();
        await checkFailure('The question for "Draft the order" was not sent. Price it.');
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
    });

    test("a question failing while the app saves the draft to show another chat, or deletes its conversation, is said not sent", async () => {
        expect.errors(2);
        const server = serveApp({
            conversations: [
                makeModeConversation(),
                makeModeConversation({ id: 9, name: "Draft the invoice", draft: false }),
            ],
        });
        const heldUnlink = Promise.withResolvers();
        onRpc("ai.conversation", "unlink", async ({ args }) => {
            expect.step(["unlink", args[0]]);
            await heldUnlink.promise;
            server.conversations = server.conversations.filter(({ id }) => !args[0].includes(id));
            return true;
        });
        const holdSave = serveDraftSaves();
        let heldAsk = null;
        onRpc("ai.conversation", "app_ask", async () => {
            expect.step("app_ask");
            await heldAsk.promise;
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        /** Wait for Odoo's dialog of the failure, check the app's warning reads `text`, whole, and close the dialog. */
        const checkFailure = async (text) => {
            await expect.waitForErrors(["The AI Assistant is away."]);
            await waitFor(".o_error_dialog:contains(The AI Assistant is away.)");
            expect(queryAllTexts(".o_notification_content").filter((notice) => notice.startsWith("The question for"))).toEqual([text]);
            const content = getComputedStyle(queryOne(".o_ai_assistant_not_sent .o_notification_content"));
            expect([content.whiteSpace, content.webkitLineClamp, content.overflowY]).toEqual(["pre-line", "none", "auto"]);
            expect(content.maxHeight).not.toBe("none");
            await contains(".o_error_dialog .modal-footer .btn-primary").click();
        };
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        heldAsk = Promise.withResolvers();
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(DRAFT_FIELD).edit("Draft Edited", { confirm: "blur" });
        const releaseSave = holdSave();
        await openSidebarConversation(1);
        await expect.waitForSteps([["web_save", { name: "Draft Edited" }]]);
        heldAsk.resolve();
        await checkFailure('The question for "Draft the order" was not sent. Price it.');
        releaseSave();
        await waitFor(".o_ai_assistant_question:contains(Question of 9)");
        expect.verifySteps([["app_messages", 9]]);
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
        for (const close of queryAll(".o_notification_close")) {
            await click(close);
        }

        heldAsk = Promise.withResolvers();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(".o_ai_assistant_conversation.active .o_ai_assistant_delete").click();
        await contains(".modal-footer .btn-primary").click();
        await expect.waitForSteps([["unlink", [9]]]);
        heldAsk.resolve();
        await checkFailure('The question for "Draft the invoice" was not sent. Price it.');
        heldUnlink.resolve();
        await waitFor(".o_ai_assistant_title:contains(New chat)");
        await expect.waitForSteps([["app_conversations", false]]);
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
    });

    test("a question failing while another conversation is deleted on the way to a third is said not sent, kept on screen once the composer was edited", async () => {
        expect.errors(2);
        const server = serveApp({
            conversations: [
                makeModeConversation(),
                makeModeConversation({ id: 9, name: "Draft the invoice", draft: false }),
                makeModeConversation({ id: 10, name: "Draft the quote", draft: false }),
            ],
        });
        onRpc("ai.conversation", "unlink", ({ args }) => {
            expect.step(["unlink", args[0]]);
            server.conversations = server.conversations.filter(({ id }) => !args[0].includes(id));
            return true;
        });
        const holdSave = serveDraftSaves();
        let heldAsk = null;
        onRpc("ai.conversation", "app_ask", async () => {
            expect.step("app_ask");
            await heldAsk.promise;
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        const notices = () =>
            queryAllTexts(".o_notification_content").filter((notice) => notice.startsWith("The question for"));
        /** Wait for Odoo's dialog of the failure, check the app's warning reads `text`, close the dialog. */
        const checkFailure = async (text) => {
            await expect.waitForErrors(["The AI Assistant is away."]);
            await waitFor(".o_error_dialog:contains(The AI Assistant is away.)");
            expect(notices()).toEqual([text]);
            await contains(".o_error_dialog .modal-footer .btn-primary").click();
        };
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        // On the way to the second conversation, the draft saving, the third is deleted.
        heldAsk = Promise.withResolvers();
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(DRAFT_FIELD).edit("Draft Edited", { confirm: "blur" });
        const releaseSave = holdSave();
        await openSidebarConversation(1);
        await expect.waitForSteps([["web_save", { name: "Draft Edited" }]]);
        await contains(".o_ai_assistant_conversation:eq(2) .o_ai_assistant_delete").click();
        await contains(".modal-footer .btn-primary").click();
        await expect.waitForSteps([["unlink", [10]], ["app_conversations", 8]]);
        heldAsk.resolve();
        await checkFailure('The question for "Draft the order" was not sent. Price it.');
        for (const close of queryAll(".o_notification_close")) {
            await click(close);
        }
        releaseSave();
        await waitFor(".o_ai_assistant_question:contains(Question of 9)");
        expect.verifySteps([["app_messages", 9]]);

        // Edited in the composer while it is sent: its warning stays, the only copy of its text.
        heldAsk = Promise.withResolvers();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(".o_ai_assistant_new_chat").click();
        await waitFor(".o_ai_assistant_title:contains(New chat)");
        await contains(".o_ai_assistant_question_input").edit("Price it again.");
        heldAsk.resolve();
        await checkFailure('The question for "Draft the invoice" was not sent. Price it.');
        await advanceTime(10000);
        expect(notices()).toEqual(['The question for "Draft the invoice" was not sent. Price it.']);
    });

    test("while the next draft loads, the pane keeps the form on screen, and a form on screen already stays without loading again", async () => {
        serveApp({
            conversations: [
                makeModeConversation(),
                makeModeConversation({ id: 9, draft: { model: "test.draft", id: 2, name: "Draft Beta" } }),
                makeModeConversation({ id: 10, draft: { model: "test.draft", id: 3, name: "Draft Gamma" } }),
            ],
        });
        const heldReads = {};
        onRpc("test.draft", "web_read", async ({ args }) => {
            expect.step(["web_read", args[0]]);
            await heldReads[args[0][0]]?.promise;
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });
        const [gammaId] = MockServer.env["test.draft"].create([{ name: "Draft Gamma" }]);
        expect(gammaId).toBe(3);
        const loadingField = ".o_ai_assistant_draft_form[inert] .o_field_widget[name=name] input";

        heldReads[2] = Promise.withResolvers();
        await openSidebarConversation(1);
        await expect.waitForSteps([["app_messages", 9], ["web_read", [2]]], { ignoreOrder: true });
        expect(loadingField).toHaveValue("Draft Acme");
        heldReads[3] = Promise.withResolvers();
        await openSidebarConversation(2);
        await expect.waitForSteps([["app_messages", 10], ["web_read", [3]]], { ignoreOrder: true });
        await animationFrame();
        expect(loadingField).toHaveValue("Draft Acme");
        heldReads[3].resolve();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Gamma)");

        heldReads[1] = Promise.withResolvers();
        await openSidebarConversation(0);
        await expect.waitForSteps([["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });
        expect(loadingField).toHaveValue("Draft Gamma");
        await openSidebarConversation(2);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Gamma)");
        heldReads[1].resolve();
        heldReads[2].resolve();
        await animationFrame();
        expect(DRAFT_FIELD).toHaveValue("Draft Gamma");
        expect.verifySteps([["app_messages", 10]]);
    });

    test("a draft the tools set while the form holds changes waits under a banner, the form taking input, until Show saves them and loads it", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        stepDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await waitFor(BANNER);
        expect(`${BANNER} span`).toHaveText("The assistant may have changed this draft.");
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");
        await contains(DRAFT_FIELD).edit("Draft Acme Edited Again", { confirm: false });
        expect.verifySteps([]);

        const release = holdSave();
        await contains(SHOW).click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited Again" }]]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        release();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_read", [2]]]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited Again");
    });

    test("sending a question saves the draft first, and a draft that cannot be saved keeps the question unsent", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => {
            expect.step(["web_save", args[1]]);
        });
        onRpc("ai.conversation", "app_ask", ({ args }) => {
            expect.step(["app_ask", args[0]]);
            return {
                conversation: makeModeConversation(),
                message: makeMessage({ id: 81, question: args[0], answer_html: false, state: "pending" }),
            };
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).clear({ confirm: false });
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_question_input").press("Enter");
        await waitFor(".o_ai_assistant_draft .o_field_invalid[name=name]");
        await waitFor(".o_ai_assistant_send:enabled");
        expect.verifySteps([]);
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([
            ["web_save", { name: "Draft Acme Edited" }],
            ["app_ask", "Price it."],
            ["app_conversations", 8],
        ]);
        expect(".o_ai_assistant_question_input").toHaveValue("");
    });

    test("a question goes as it was sent, with its file, however the composer is edited while the draft saves", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        serveModeAsk();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await click(".o_ai_assistant_file_input");
        await setInputFiles([new File(["part,quantity\n"], "parts.csv")]);
        await waitFor(".o_ai_assistant_file:contains(parts.csv)");
        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        const release = holdSave();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(".o_ai_assistant_file_remove").not.toBeEnabled();
        await contains(".o_ai_assistant_question_input").edit("Then ship it.");

        release();
        await expect.waitForSteps([["app_ask", "Price it.", "parts.csv"], ["app_conversations", 8]]);
        expect(".o_ai_assistant_question_input").toHaveValue("Then ship it.");
    });

    test("a question sent while Show saves the draft waits for that save, and one that fails keeps the form, its changes, the banner and the question", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", () => {
            throw makeServerError({ message: "This name is taken." });
        });
        const holdSave = serveDraftSaves();
        serveModeAsk();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        sendDraft(8, 2);
        const release = holdSave();
        await contains(SHOW).click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        await contains(".o_ai_assistant_send").click();

        release();
        await contains(".o_form_error_dialog .btn:contains(Stay here)").click();
        await waitFor(BANNER);
        expect(".o_form_error_dialog").toHaveCount(0);
        expect.verifySteps([]);
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");
    });

    test("a question's save takes no input, and a draft the tools set while it runs waits under the banner, then loads once it has settled", async () => {
        const server = serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        const holdRead = holdDraftReads();
        serveModeAsk();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        const release = holdSave();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        // Stored as the tools store it: the lists the app reloads once the question is sent carry it.
        server.conversations[0].draft = { model: "test.draft", id: 2, name: "Draft Beta" };
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await waitFor(".o_ai_assistant_draft_form[inert] .o_ai_assistant_draft_waiting");
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");

        const releaseRead = holdRead(2);
        release();
        await expect.waitForSteps(["web_read", ["app_ask", "Price it.", undefined], ["app_conversations", 8]], {
            ignoreOrder: true,
        });
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        releaseRead();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("a file replaced while the draft saves stops the question, and a file attached while one without is sent stays", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        serveModeAsk();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await click(".o_ai_assistant_file_input");
        await setInputFiles([new File(["part,quantity\n"], "parts.csv")]);
        await waitFor(".o_ai_assistant_file:contains(parts.csv)");
        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        let release = holdSave();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        // The paperclip is disabled while a question is sent: the file input it opens takes the file.
        await click(".o_ai_assistant_file_input");
        await setInputFiles([new File(["part,quantity\n"], "other.csv")]);
        release();
        await waitFor(".o_ai_assistant_send:enabled");
        expect.verifySteps([]);
        expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
        expect(".o_ai_assistant_file").toHaveText("other.csv");

        await contains(".o_ai_assistant_file_remove").click();
        await contains(DRAFT_FIELD).edit("Draft Acme Typed", { confirm: false });
        release = holdSave();
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Typed" }]]);
        await click(".o_ai_assistant_file_input");
        await setInputFiles([new File(["part,quantity\n"], "next.csv")]);
        release();
        await expect.waitForSteps([["app_ask", "Price it.", undefined], ["app_conversations", 8]]);
        await animationFrame();
        expect(".o_ai_assistant_question_input").toHaveValue("");
        expect(".o_ai_assistant_file").toHaveText("next.csv");
    });

    test("Retry saves the draft first, and a draft that cannot be saved keeps the question unasked", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("ai.conversation", "app_messages", () => [
            makeMessage({ id: 80, answer_html: "<p>No model answered.</p>", state: "unavailable", can_retry: true }),
        ]);
        serveDraftSaves();
        onRpc("ai.conversation", "app_retry", ({ args }) => {
            expect.step(["app_retry", args[1]]);
            return {
                conversation: makeModeConversation(),
                message: makeMessage({ id: 81, answer_html: false, state: "pending" }),
            };
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8]]);

        await contains(DRAFT_FIELD).clear({ confirm: false });
        await contains(".o_ai_assistant_retry").click();
        await waitFor(".o_ai_assistant_draft .o_field_invalid[name=name]");
        await waitFor(".o_ai_assistant_retry:enabled");
        expect.verifySteps([]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_retry").click();
        await expect.waitForSteps([
            ["web_save", { name: "Draft Acme Edited" }],
            ["app_retry", 80],
            ["app_conversations", 8],
        ]);
    });

    test("a question retried before the employee opens another conversation leaves them there, with its own messages", async () => {
        serveApp({
            conversations: [
                makeModeConversation(),
                makeModeConversation({
                    id: 9,
                    name: "Draft the invoice",
                    draft: { model: "test.draft", id: 2, name: "Draft Beta" },
                }),
            ],
        });
        const unanswered = { id: 80, answer_html: "<p>No model answered.</p>", state: "unavailable", can_retry: true };
        onRpc("ai.conversation", "app_messages", ({ args, parent }) =>
            args[0][0] === 8 ? [makeMessage(unanswered)] : parent()
        );
        const heldRetry = Promise.withResolvers();
        onRpc("ai.conversation", "app_retry", async ({ args }) => {
            expect.step(["app_retry", args[1]]);
            await heldRetry.promise;
            return {
                conversation: makeModeConversation(),
                message: makeMessage({ id: 80, answer_html: false, state: "pending" }),
            };
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8]]);

        await contains(".o_ai_assistant_retry").click();
        await expect.waitForSteps([["app_retry", 80]]);
        await openSidebarConversation(1);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect.verifySteps([["app_messages", 9]]);

        heldRetry.resolve();
        await expect.waitForSteps([["app_conversations", 9]]);
        await animationFrame();
        expect(".o_ai_assistant_title").toHaveText("Draft the invoice");
        expect(queryAllTexts(".o_ai_assistant_question")).toEqual(["Question of 9"]);
    });

    test("Show whose save throws keeps the form, taking input with its changes, under the banner", async () => {
        expect.errors(1);
        serveApp({ conversations: [makeModeConversation()] });
        let isSaveBroken = true;
        patchWithCleanup(FormController.prototype, {
            async beforeLeave(options) {
                if (isSaveBroken) {
                    isSaveBroken = false;
                    throw new Error("The save broke.");
                }
                return super.beforeLeave(options);
            },
        });
        stepDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        sendDraft(8, 2);
        await contains(SHOW).click();
        await expect.waitForErrors(["The save broke."]);
        await waitFor(BANNER);
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");
        expect.verifySteps([]);
    });

    test("a draft whose form fails to load is said so in the pane, and loaded again only for another draft or answer", async () => {
        // Stored as the tools store it: the lists the app reads again carry it.
        serveApp({
            conversations: [makeModeConversation({ draft: { model: "test.draft", id: 2, name: "Draft Beta" } })],
        });
        let goneId = null;
        onRpc("test.draft", "web_read", ({ args }) => {
            if (args[0][0] === 2) {
                expect.step("refused read");
                throw makeServerError({ message: "The draft cannot be read." });
            }
            // As the server answers for a record deleted since.
            if (args[0][0] === goneId) {
                return [];
            }
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        const failure = ".o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error";
        await waitFor(`${failure}:contains(The draft cannot be read.)`);
        expect(".o_ai_assistant_draft .o_form_view").toHaveCount(0);
        expect(".o_ai_assistant_title").toHaveText("Draft the order");
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], "refused read"], { ignoreOrder: true });

        sendAnswer(9, makeMessage({ id: 91 }));
        await expect.waitForSteps([["app_conversations", 8]]);
        await animationFrame();
        expect.verifySteps([]);
        expect(`${failure}:contains(The draft cannot be read.)`).toHaveCount(1);

        sendDraft(8, 2);
        await expect.waitForSteps(["refused read"]);
        await waitFor(`${failure}:contains(The draft cannot be read.)`);

        [goneId] = MockServer.env["test.draft"].create([{ name: "Draft Gone" }]);
        sendDraft(8, goneId);
        await waitFor(`${failure}:contains(It may have been deleted)`);
        expect(".o_ai_assistant_draft .o_form_view").toHaveCount(0);

        sendDraft(8, 1);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Acme)");
        expect(".o_ai_assistant_draft_error").toHaveCount(0);
    });

    test("a draft whose read fails on another server error is shown as Odoo shows it, the pane saying no more than that it could not be opened", async () => {
        expect.errors(1);
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_read", ({ args }) => {
            if (args[0][0] === 2) {
                throw makeServerError({ errorName: "builtins.KeyError", message: "The read broke." });
            }
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        sendDraft(8, 2);
        await expect.waitForErrors(["The read broke."]);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error");
        expect(".o_ai_assistant_draft_error").toHaveText("This draft could not be opened.");
        expect(".o_ai_assistant_draft .o_form_view").toHaveCount(0);
    });

    test("a draft whose read loses the connection is shown as Odoo shows it, the pane saying no more than that it could not be opened", async () => {
        expect.errors(1);
        serveApp({ conversations: [makeModeConversation()] });
        let isConnectionLost = false;
        onRpc("/web/dataset/call_kw/test.draft/web_read", () => {
            if (isConnectionLost) {
                isConnectionLost = false;
                return new Response("", { status: 502 });
            }
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        isConnectionLost = true;
        sendDraft(8, 2);
        await expect.waitForErrors([
            `Connection to "/web/dataset/call_kw/test.draft/web_read" couldn't be established or was interrupted`,
        ]);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error");
        expect(".o_ai_assistant_draft_error").toHaveText("This draft could not be opened.");
        expect(".o_ai_assistant_draft .o_form_view").toHaveCount(0);
    });

    test("an Owl error in the draft's form is shown as Odoo shows it, the pane saying no more than that it could not be opened", async () => {
        expect.errors(1);
        // Owl renders the field, which fails as it reads what it shows.
        class BrokenField extends Component {
            static template = xml`<span t-out="this.shown"/>`;

            get shown() {
                throw new Error("The field broke.");
            }
        }
        registry.category("fields").add("ai_assistant_test_broken", { component: BrokenField });
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <sheet>
                        <group>
                            <field name="name"/>
                            <field name="quantity" widget="ai_assistant_test_broken" invisible="name != 'Draft Beta'"/>
                        </group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        sendDraft(8, 2);
        await expect.waitForErrors(["The field broke."]);
        await waitFor(".o_error_dialog");
        expect(".o_ai_assistant_draft_error").toHaveText("This draft could not be opened.");
        expect(".o_ai_assistant_draft .o_form_view").toHaveCount(0);
        await contains(".o_error_dialog .o-default-button").click();
        await waitForNone(".o_dialog");
        expect(".o_ai_assistant_draft_form:not([inert]) .o_ai_assistant_draft_error").toHaveCount(1);
    });

    test("the employee's own Save or Discard loads the draft waiting under the banner, taking no input meanwhile", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        const holdRead = holdDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
        // A draft the form never read: one it did shows from the read cache before its read returns.
        const [gammaId] = MockServer.env["test.draft"].create([{ name: "Draft Gamma" }]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited");
        sendDraft(8, 2);
        await waitFor(BANNER);
        const releaseSave = holdSave();
        let release = holdRead(2);
        await contains(".o_ai_assistant_draft .o_form_button_save").click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        releaseSave();
        await expect.waitForSteps(["web_read"]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        release();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);

        await contains(DRAFT_FIELD).edit("Draft Beta Edited");
        sendDraft(8, gammaId);
        await waitFor(BANNER);
        release = holdRead(gammaId);
        await contains(".o_ai_assistant_draft .o_form_button_cancel").click();
        await expect.waitForSteps(["web_read"]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        release();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Gamma)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect(MockServer.env["test.draft"].browse(2)[0].name).toBe("Draft Beta");
    });

    test("a tag picked while its read runs keeps a draft the tools set meanwhile waiting under the banner, the pane taking no input until the pick has settled, and Show saves it", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <sheet>
                        <group>
                            <field name="name"/>
                            <field name="tag_ids" widget="many2many_tags"/>
                        </group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        let heldTagRead = null;
        onRpc("test.draft.tag", "web_read", async () => {
            const held = heldTagRead;
            heldTagRead = null;
            if (held) {
                expect.step("tag read");
                await held.promise;
            }
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        heldTagRead = Promise.withResolvers();
        const releaseTagRead = heldTagRead.resolve;
        await contains(".o_ai_assistant_draft .o_field_widget[name=tag_ids] input").click();
        await contains(".o-autocomplete--dropdown-item:contains(Urgent)").click();
        await expect.waitForSteps(["tag read"]);
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await waitFor(".o_ai_assistant_draft_form[inert]");
        releaseTagRead();
        await waitFor(BANNER);
        expect(".o_ai_assistant_draft .o_field_widget[name=tag_ids] .o_tag").toHaveText("Urgent");
        expect(DRAFT_FIELD).toHaveValue("Draft Acme");

        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_save", { tag_ids: [[4, 1]] }]]);
        expect(MockServer.env["test.draft"].browse(1)[0].tag_ids).toEqual([1]);
    });

    test("drafts the tools set one after the other while the form's onchange runs give the focus back to its field once the form stays", async () => {
        TestDraft._onChanges = { name: () => {} };
        serveApp({ conversations: [makeModeConversation()] });
        let draftPane = null;
        patchWithCleanup(AiAssistantDraft.prototype, {
            setup() {
                super.setup();
                draftPane = this;
            },
        });
        let heldOnchange = null;
        onRpc("test.draft", "onchange", async () => {
            expect.step("onchange");
            await heldOnchange?.promise;
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
        const [gammaId] = MockServer.env["test.draft"].create([{ name: "Draft Gamma" }]);

        heldOnchange = Promise.withResolvers();
        await contains(DRAFT_FIELD).edit("Draft Acme Edited");
        await expect.waitForSteps(["onchange"]);
        expect(DRAFT_FIELD).toBeFocused();
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await waitFor(".o_ai_assistant_draft_form[inert]");
        expect(DRAFT_FIELD).not.toBeFocused();
        sendDraft(8, gammaId);
        await expect.waitForSteps(["draft delivered"]);
        await animationFrame();
        heldOnchange.resolve();
        await waitFor(BANNER);
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");
        expect(DRAFT_FIELD).toBeFocused();
        expect(draftPane.focusedBeforeChecks).toBe(null, {
            message: "the pane holds no field once its checks are over",
        });
        expect.verifySteps([]);
    });

    test("an onchange failing as the pane applies what is typed is shown once, and a draft the tools set meanwhile waits under the banner", async () => {
        expect.errors(1);
        TestDraft._onChanges = { name: () => {} };
        const server = serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "onchange", ({ args }) => {
            expect.step(["onchange", args[1].name]);
            throw makeServerError({ message: "The onchange broke." });
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Broken", { confirm: false });
        // Stored as the tools store it: the lists the app reloads below carry it.
        server.conversations[0].draft = { model: "test.draft", id: 2, name: "Draft Beta" };
        sendDraft(8, 2);
        await expect.waitForErrors(["The onchange broke."]);
        await waitFor(".o_error_dialog");
        expect(".o_dialog").toHaveCount(1);
        expect.verifySteps([["onchange", "Draft Acme Broken"]]);
        await contains(".o_error_dialog .o-default-button").click();
        await waitForNone(".o_dialog");
        await waitFor(BANNER);

        // The app renders on: another conversation's answer lists them again.
        server.conversations[0].name = "Draft the order, priced";
        sendAnswer(9, makeMessage({ id: 91 }));
        await waitFor(".o_ai_assistant_title:contains(Draft the order, priced)");
        expect.verifySteps([["app_conversations", 8]]);
        expect(BANNER).toHaveCount(1);
        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
    });

    test("a field failing with an Error as the pane applies its input is shown as Odoo shows it, and the form, holding no change, gives way to the draft the tools set", async () => {
        expect.errors(1);
        serveApp({ conversations: [makeModeConversation()] });
        let isInputBroken = false;
        patchWithCleanup(RelationalModel.prototype, {
            _askChanges() {
                if (isInputBroken) {
                    isInputBroken = false;
                    return Promise.reject(new Error("The input broke."));
                }
                return super._askChanges(...arguments);
            },
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        isInputBroken = true;
        sendDraft(8, 2);
        await expect.waitForErrors(["The input broke."]);
        await waitFor(".o_error_dialog");
        expect(".o_dialog").toHaveCount(1);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        await contains(".o_error_dialog .o-default-button").click();
        await waitForNone(".o_dialog");
        expect(`${DRAFT_FIELD}:value(Draft Beta)`).toHaveCount(1);
    });

    test("a box ticked just before the tools set a draft keeps it waiting under the banner, and Show saves the tick", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <sheet>
                        <group>
                            <field name="name"/>
                            <field name="tag_ids" widget="many2many_checkboxes"/>
                        </group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        const checkbox = ".o_ai_assistant_draft .o_field_widget[name=tag_ids] input[type=checkbox]";
        await waitFor(checkbox);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        // Within the field's debounce, which applies the tick to the record later.
        await contains(checkbox).click();
        sendDraft(8, 2);
        await waitFor(BANNER);
        expect(checkbox).toBeChecked();
        expect(DRAFT_FIELD).toHaveValue("Draft Acme");

        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_save", { tag_ids: [[4, 1]] }]]);
        expect(MockServer.env["test.draft"].browse(1)[0].tag_ids).toEqual([1]);
    });

    test("a line changed while its onchange runs keeps a draft the tools set meanwhile waiting under the banner", async () => {
        TestDraftLine._onChanges = { name: () => {} };
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <sheet>
                        <group><field name="name"/></group>
                        <field name="line_ids">
                            <list editable="bottom"><field name="name"/></list>
                        </field>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        let heldOnchange = null;
        onRpc("test.draft.line", "onchange", async () => {
            expect.step("line onchange");
            await heldOnchange?.promise;
        });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
        MockServer.env["test.draft"].write([1], { line_ids: [[0, 0, { name: "Line Acme" }]] });
        sendAnswer(8, makeMessage({ id: 81 }));
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_data_row:contains(Line Acme)");
        expect.verifySteps([["app_conversations", 8]]);

        const draftName = ".o_ai_assistant_draft .o_inner_group .o_field_widget[name=name] input";
        await contains(".o_ai_assistant_draft .o_data_row .o_data_cell[name=name]").click();
        heldOnchange = Promise.withResolvers();
        await contains(".o_ai_assistant_draft .o_data_row .o_field_widget[name=name] input").edit("Line Acme Renamed", {
            confirm: false,
        });
        await contains(draftName).click();
        await expect.waitForSteps(["line onchange"]);
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await animationFrame();
        heldOnchange.resolve();
        await waitFor(BANNER);
        expect(draftName).toHaveValue("Draft Acme");

        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect.verifySteps([["web_save", { line_ids: [[1, 1, { name: "Line Acme Renamed" }]] }]]);
    });

    test("a date and time typed in the draft's form, not yet applied, keeps a draft the tools set waiting under the banner, and Show saves it", async () => {
        mockTimeZone(0);
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <sheet>
                        <group>
                            <field name="name"/>
                            <field name="deadline"/>
                        </group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        const deadlineInput = ".o_ai_assistant_draft .o_field_widget[name=deadline] input";
        await contains(deadlineInput).edit("12/01/2026 10:00:00", { confirm: false });
        sendDraft(8, 2);
        await waitFor(BANNER);
        expect(deadlineInput).toHaveValue("12/01/2026 10:00:00");

        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect.verifySteps([["web_save", { deadline: "2026-12-01 10:00:00" }]]);
    });

    test("a value left invalid, applied or only typed, keeps a draft the tools set waiting under the banner, and Discard then loads it", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <sheet>
                        <group>
                            <field name="name"/>
                            <field name="quantity"/>
                        </group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        stepDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(".o_ai_assistant_draft .o_field_widget[name=quantity] input").edit("many");
        await waitFor(".o_ai_assistant_draft .o_field_invalid[name=quantity]");
        sendDraft(8, 2);
        await waitFor(BANNER);
        expect(".o_ai_assistant_draft .o_field_widget[name=quantity] input").toHaveValue("many");
        expect.verifySteps([]);

        await contains(".o_ai_assistant_draft .o_form_button_cancel").click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_read", [2]]]);

        await contains(".o_ai_assistant_draft .o_field_widget[name=quantity] input").edit("many", { confirm: false });
        sendDraft(8, 1);
        await waitFor(BANNER);
        expect(".o_ai_assistant_draft .o_field_invalid[name=quantity] input").toHaveValue("many");
        expect(DRAFT_FIELD).toHaveValue("Draft Beta");
        expect.verifySteps([]);
    });

    test("a save button of the draft's form loads the draft waiting under the banner once it has saved", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header><button special="save" string="Keep"/></header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        sendDraft(8, 2);
        await waitFor(BANNER);
        await contains(".o_ai_assistant_draft .o_form_statusbar button:contains(Keep)").click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("a conversation opened while a button of the draft's form runs shows its own draft at once, the form before left by the app's save alone", async () => {
        expect.errors(1);
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header>
                        <button name="action_price" type="object" string="Price"
                                context="{'price_date': context_today().nope()}"/>
                    </header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
        };
        serveApp({
            conversations: [
                makeModeConversation(),
                makeModeConversation({
                    id: 9,
                    name: "Draft the invoice",
                    draft: { model: "test.draft", id: 2, name: "Draft Beta" },
                }),
            ],
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(".o_ai_assistant_draft .o_form_statusbar button[name=action_price]").click();
        await expect.waitForErrors([BROKEN_CONTEXT_ERROR]);
        await contains(".o_error_dialog .o-default-button").click();
        await waitForNone(".o_dialog");
        patchWithCleanup(FormController.prototype, {
            beforeLeave(options) {
                expect.step("leave");
                return super.beforeLeave(options);
            },
        });
        // Odoo calls no afterExecuteActionButton for it: to the pane, the button runs still.
        await openSidebarConversation(1);
        await waitFor(".o_ai_assistant_title:contains(Draft the invoice)");
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps(["leave", ["app_messages", 9]]);
    });

    test("once a question's save succeeds, the draft waiting under the banner loads, taking no input meanwhile", async () => {
        const server = serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        const holdRead = holdDraftReads();
        serveModeAsk();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        // Stored as the tools store it: the lists the app reloads once the question is sent carry it.
        server.conversations[0].draft = { model: "test.draft", id: 2, name: "Draft Beta" };
        sendDraft(8, 2);
        await waitFor(BANNER);
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        const releaseSave = holdSave();
        const releaseRead = holdRead(2);
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");

        releaseSave();
        await expect.waitForSteps(["web_read", ["app_ask", "Price it.", undefined], ["app_conversations", 8]], {
            ignoreOrder: true,
        });
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        releaseRead();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("a button of the draft's form saves it as the pane's saves do, and a draft the tools set while its action runs waits under the banner, the form taking input", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header><button name="action_price" type="object" string="Price"/></header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        stepDraftReads();
        const heldPrice = Promise.withResolvers();
        onRpc("test.draft", "action_price", async ({ args }) => {
            expect.step(["action_price", args[0]]);
            await heldPrice.promise;
            return false;
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        const releaseSave = holdSave();
        expect(DRAFT_FIELD).toBeFocused();
        // As its hotkey presses it, the focus left in the field: the pane takes it out once the save starts.
        queryOne(".o_ai_assistant_draft .o_form_statusbar button[name=action_price]").click();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        expect(DRAFT_FIELD).not.toBeFocused();

        releaseSave();
        await expect.waitForSteps([["action_price", [1]]]);
        await animationFrame();
        expect(".o_ai_assistant_draft_form").not.toHaveAttribute("inert");
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await waitFor(BANNER);
        expect.verifySteps([]);

        heldPrice.resolve();
        // The button's own reload, of the record on screen.
        await expect.waitForSteps([["web_read", [1]]]);
        await animationFrame();
        expect(BANNER).toHaveCount(1);
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");

        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_read", [2]]]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("a button failing before its action runs leaves the pane taking input, a draft the tools set then waiting for Show only", async () => {
        expect.errors(1);
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header>
                        <button name="action_price" type="object" string="Price"
                                context="{'price_date': context_today().nope()}"/>
                    </header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "action_price", () => expect.step("action_price"));
        stepDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(".o_ai_assistant_draft .o_form_statusbar button[name=action_price]").click();
        await expect.waitForErrors([BROKEN_CONTEXT_ERROR]);
        await contains(".o_error_dialog .o-default-button").click();
        await waitForNone(".o_dialog");
        expect(".o_ai_assistant_draft_form").not.toHaveAttribute("inert");
        // Odoo calls no afterExecuteActionButton for it: to the pane, the button runs still.
        sendDraft(8, 2);
        await waitFor(BANNER);
        expect.verifySteps([]);
        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect.verifySteps([["web_read", [2]]]);

        // The form that replaced it runs no button: the pane, idle, loads a draft by itself.
        sendDraft(8, 1);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Acme)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_read", [1]]]);
    });

    test("a button whose save fails runs no more: once the form is saved, a draft the tools set loads by itself", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header><button name="action_price" type="object" string="Price"/></header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "action_price", () => expect.step("action_price"));
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).clear({ confirm: false });
        await contains(".o_ai_assistant_draft .o_form_statusbar button[name=action_price]").click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_invalid[name=name]");
        await contains(DRAFT_FIELD).edit("Draft Acme Fixed", { confirm: false });
        await contains(".o_ai_assistant_draft .o_form_button_save").click();
        await waitFor(".o_ai_assistant_draft .o_form_status_indicator_buttons.invisible");
        expect.verifySteps([["web_save", { name: "Draft Acme Fixed" }]]);

        sendDraft(8, 2);
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([]);
    });

    test("a cancel button of the draft's form, as Discard, drops its edits and loads the draft waiting under the banner", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header>
                        <button name="action_price" type="object" string="Price"/>
                        <button special="cancel" string="Drop"/>
                    </header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        stepDraftReads();
        const heldPrice = Promise.withResolvers();
        onRpc("test.draft", "action_price", async () => {
            expect.step("action_price");
            await heldPrice.promise;
            return false;
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(".o_ai_assistant_draft .o_form_statusbar button[name=action_price]").click();
        await expect.waitForSteps(["action_price"]);
        sendDraft(8, 2);
        await waitFor(BANNER);
        heldPrice.resolve();
        await expect.waitForSteps([["web_read", [1]]]);
        await animationFrame();
        expect(BANNER).toHaveCount(1);
        expect(DRAFT_FIELD).toHaveValue("Draft Acme");

        await contains(".o_ai_assistant_draft .o_form_statusbar button:contains(Drop)").click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        // Drop's own reload, of the form it leaves.
        expect.verifySteps([["web_read", [1]], ["web_read", [2]]], { ignoreOrder: true });

        // On a form holding an edit, Drop drops it, then loads the draft waiting.
        await contains(DRAFT_FIELD).edit("Draft Edited", { confirm: "blur" });
        sendDraft(8, 1);
        await waitFor(BANNER);
        expect(DRAFT_FIELD).toHaveValue("Draft Edited");
        await contains(".o_ai_assistant_draft .o_form_statusbar button:contains(Drop)").click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Acme)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_read", [2]], ["web_read", [1]]], { ignoreOrder: true });
    });

    test("a draft the tools set while a wizard of the draft's form is open waits under the banner, and a second wizard failing to open leaves the pane taking input", async () => {
        expect.errors(1);
        class BrokenField extends Component {
            static template = xml`<span/>`;

            setup() {
                throw new Error("The wizard broke.");
            }
        }
        registry.category("fields").add("ai_assistant_test_broken", { component: BrokenField });
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header><button name="action_rename" type="object" string="Rename"/></header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
            "form,99": /* xml */ `
                <form>
                    <field name="name"/>
                    <footer>
                        <button string="Apply" special="save" class="btn-primary"/>
                        <button name="action_next" type="object" string="Next"/>
                    </footer>
                </form>`,
            "form,98": /* xml */ `<form><field name="name" widget="ai_assistant_test_broken"/></form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        serveDraftSaves();
        stepDraftReads();
        const opening =
            (viewId) =>
            ({ args }) => ({
                type: "ir.actions.act_window",
                res_model: "test.draft",
                res_id: args[0][0],
                views: [[viewId, "form"]],
                target: "new",
            });
        onRpc("test.draft", "action_rename", opening(99));
        onRpc("test.draft", "action_next", opening(98));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(".o_ai_assistant_draft .o_form_statusbar button[name=action_rename]").click();
        await waitFor(".modal .o_form_view");
        expect.verifySteps([["web_read", [1]]]);
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await waitFor(BANNER);
        expect.verifySteps([]);

        await contains(".modal .o_field_widget[name=name] input").edit("Draft Acme Renamed");
        await contains(".modal-footer button:contains(Apply)").click();
        // The button's own reload, of the record on screen, which the wizard renamed.
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Acme Renamed)");
        expect(".modal").toHaveCount(0);
        expect(BANNER).toHaveCount(1);
        expect.verifySteps([
            ["web_save", { name: "Draft Acme Renamed" }],
            ["web_read", [1]],
        ]);
        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_read", [2]]]);

        await contains(".o_ai_assistant_draft .o_form_statusbar button[name=action_rename]").click();
        await waitFor(".modal .o_form_view");
        await contains(".modal-footer button:contains(Next)").click();
        await expect.waitForErrors(["The wizard broke."]);
        await contains(".o_error_dialog .o-default-button").click();
        await waitForNone(".o_dialog");
        expect(".o_ai_assistant_draft_form").not.toHaveAttribute("inert");
        await contains(DRAFT_FIELD).edit("Draft Beta Unfrozen");
        await contains(".o_ai_assistant_draft .o_form_button_save").click();
        await waitFor(".o_ai_assistant_draft .o_form_status_indicator_buttons.invisible");
        expect.verifySteps([
            ["web_read", [2]],
            ["web_read", [2]],
            ["web_save", { name: "Draft Beta Unfrozen" }],
        ]);
        expect(MockServer.env["test.draft"].browse(2)[0].name).toBe("Draft Beta Unfrozen");
    });

    test("the save Odoo makes as the browser tab is hidden is one of the pane's: no input until it has settled, and a draft the tools set meanwhile waits for it", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        const holdRead = holdDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        const releaseSave = holdSave();
        await hideTab();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");

        const releaseRead = holdRead(2);
        sendDraft(8, 2);
        await waitFor(".o_ai_assistant_draft_form[inert] .o_ai_assistant_draft_waiting");
        releaseSave();
        await expect.waitForSteps(["web_read"]);
        expect(".o_ai_assistant_draft_form").toHaveAttribute("inert");
        releaseRead();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect.verifySteps([]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("a draft the tools set while a dialog of the draft's form is open waits under the banner, and the dialog's line lands on the form Show saves", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <sheet>
                        <group><field name="name"/></group>
                        <field name="line_ids">
                            <list><field name="name"/></list>
                            <form><field name="name"/></form>
                        </field>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        stepDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(".o_ai_assistant_draft .o_field_x2many_list_row_add button").click();
        await waitFor(".modal .o_form_view");
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        await waitFor(BANNER);
        expect.verifySteps([]);
        expect(DRAFT_FIELD).toHaveValue("Draft Acme");

        await contains(".modal .o_field_widget[name=name] input").edit("Line Acme");
        await contains(".modal .o_form_button_save").click();
        await waitFor(".o_ai_assistant_draft .o_data_row:contains(Line Acme)");
        expect(".modal").toHaveCount(0);
        expect(BANNER).toHaveCount(1);
        expect.verifySteps([]);

        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect.verifySteps([["web_read", [2]]]);
        const [draft] = MockServer.env["test.draft"].browse(1);
        const lines = MockServer.env["test.draft.line"].browse(draft.line_ids);
        expect(lines.map(({ name }) => name)).toEqual(["Line Acme"]);
    });

    test("a draft the tools set while a confirmation of the draft's form is open waits under the banner past a save meanwhile, until Show", async () => {
        TestDraft._views = {
            form: /* xml */ `
                <form>
                    <header><button name="action_price" type="object" string="Price" confirm="Price it?"/></header>
                    <sheet>
                        <group><field name="name"/></group>
                    </sheet>
                </form>`,
        };
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        stepDraftReads();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_read", [1]]], { ignoreOrder: true });

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_draft .o_form_statusbar button[name=action_price]").click();
        await waitFor(".modal:contains(Price it?)");
        const releaseSave = holdSave();
        await hideTab();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        releaseSave();
        await waitFor(BANNER);
        await animationFrame();
        expect(BANNER).toHaveCount(1);
        expect.verifySteps([]);
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");

        await contains(".modal .btn-secondary").click();
        await animationFrame();
        expect(BANNER).toHaveCount(1);
        expect.verifySteps([]);
        await contains(SHOW).click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect.verifySteps([["web_read", [2]]]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("a draft the tools set while the save as the browser tab is hidden runs waits under the banner, past that save throwing, until the employee's Save", async () => {
        expect.errors(1);
        serveApp({ conversations: [makeModeConversation()] });
        let heldSave = Promise.withResolvers();
        onRpc("test.draft", "web_save", async ({ args }) => {
            expect.step(["web_save", args[1]]);
            const held = heldSave;
            heldSave = null;
            if (held) {
                await held.promise;
                throw makeServerError({ errorName: "builtins.KeyError", message: "The save broke." });
            }
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        const releaseSave = heldSave.resolve;
        await hideTab();
        await expect.waitForSteps([["web_save", { name: "Draft Acme Edited" }]]);
        stepDraftDeliveries();
        sendDraft(8, 2);
        await expect.waitForSteps(["draft delivered"]);
        releaseSave();
        await expect.waitForErrors(["The save broke."]);
        await contains(".o_error_dialog .o-default-button").click();
        await waitForNone(".o_dialog");
        await waitFor(BANNER);
        expect(DRAFT_FIELD).toHaveValue("Draft Acme Edited");

        await contains(".o_ai_assistant_draft .o_form_button_save").click();
        await waitFor(".o_ai_assistant_draft_form:not([inert]) .o_field_widget[name=name] input:value(Draft Beta)");
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["web_save", { name: "Draft Acme Edited" }]]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("closing the error dialog of a draft's save without a choice is Stay here: the draft takes input again, with its changes", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => {
            expect.step(["web_save", args[1]]);
            if (args[1].name === "Draft Acme Taken") {
                throw makeServerError({ message: "This name is taken." });
            }
        });
        serveModeAsk();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Taken", { confirm: false });
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        for (const close of [() => press("Escape"), () => click(".o_form_error_dialog .btn-close")]) {
            await contains(".o_ai_assistant_send:enabled").click();
            await waitFor(".o_form_error_dialog");
            await close();
            await animationFrame();
            expect(".o_form_error_dialog").toHaveCount(0);
            expect(".o_ai_assistant_draft_form").not.toHaveAttribute("inert");
            expect(DRAFT_FIELD).toHaveValue("Draft Acme Taken");
            expect(".o_ai_assistant_question_input").toHaveValue("Price it.");
            expect.verifySteps([["web_save", { name: "Draft Acme Taken" }]]);
        }

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_send:enabled").click();
        await expect.waitForSteps([
            ["web_save", { name: "Draft Acme Edited" }],
            ["app_ask", "Price it.", undefined],
            ["app_conversations", 8],
        ]);
    });

    test("a redirect from the error dialog of a draft's save leaves the app while that save waits on the dialog", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", () => {
            throw makeServerError({
                type: "RedirectWarning",
                args: [
                    "This name is taken.",
                    {
                        type: "ir.actions.act_window",
                        res_model: "res.partner",
                        res_id: serverState.partnerId,
                        views: [[false, "form"]],
                    },
                    "Open the contact",
                    {},
                ],
            });
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await contains(".o_ai_assistant_new_chat").click();
        await contains(".o_form_error_dialog .btn:contains(Open the contact)").click();
        await waitForNone(".o_ai_assistant_app");
        expect(".o_form_error_dialog").toHaveCount(0);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme");
    });

    test("a leave that forces its way out, as a redirect does, leaves the draft's changes unsaved", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", () => expect.step("web_save"));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await getService("action").doAction(
            {
                type: "ir.actions.act_window",
                res_model: "res.partner",
                res_id: serverState.partnerId,
                views: [[false, "form"]],
            },
            { forceLeave: true }
        );
        await animationFrame();
        expect(".o_ai_assistant_app").toHaveCount(0);
        expect.verifySteps([]);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme");
    });

    test("after leaving the app, a draft over the bus reaches it no more", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        patchWithCleanup(AiAssistantApp.prototype, {
            showDraft(conversationId, draft) {
                expect.step(["showDraft", conversationId]);
                return super.showDraft(conversationId, draft);
            },
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
        await openFormView("res.partner", serverState.partnerId);
        await waitFor(".o_form_view");
        expect(".o_ai_assistant_app").toHaveCount(0);

        getService(BusPlugin).subscribe(APP_DRAFT_NOTIFICATION, () => expect.step("notified"));
        sendDraft(8, 2);
        await expect.waitForSteps(["notified"]);
        await animationFrame();
        expect.verifySteps([]);
    });

    test("a second press of Retry while the first is sent asks the question again once", async () => {
        serveApp({ conversations: [makeModeConversation({ draft: false })] });
        onRpc("ai.conversation", "app_messages", () => [
            makeMessage({ id: 80, answer_html: "<p>No model answered.</p>", state: "unavailable", can_retry: true }),
        ]);
        onRpc("ai.conversation", "app_retry", ({ args }) => {
            expect.step(["app_retry", args[1]]);
            return {
                conversation: makeModeConversation({ draft: false }),
                message: makeMessage({ id: 81, answer_html: false, state: "pending" }),
            };
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        const retryButton = await waitFor(".o_ai_assistant_retry:enabled");
        expect.verifySteps([["app_conversations", 8]]);
        // Both presses before the app renders again, which disables the button.
        retryButton.click();
        retryButton.click();
        await expect.waitForSteps([["app_retry", 80], ["app_conversations", 8]]);
        await animationFrame();
        expect.verifySteps([]);
    });

    test("a draft that cannot be saved keeps the app on it, and once saved shows the draft the tools set meanwhile", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).clear({ confirm: false });
        sendDraft(8, 2);
        await waitFor(BANNER);
        expect(DRAFT_FIELD).toHaveValue("");

        await contains(".o_ai_assistant_new_chat").click();
        await waitFor(".o_ai_assistant_draft .o_field_invalid[name=name]");
        expect(".o_ai_assistant_title").toHaveText("Draft the order");
        expect(BANNER).toHaveCount(1);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited");
        await contains(".o_ai_assistant_draft .o_form_button_save").click();
        await waitFor(`${DRAFT_FIELD}:value(Draft Beta)`);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme Edited");
    });

    test("discarding the draft's changes shows the draft the tools set meanwhile, as stored", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);

        await contains(DRAFT_FIELD).clear({ confirm: false });
        sendDraft(8, 2);
        await waitFor(BANNER);
        await contains(".o_ai_assistant_draft .o_form_button_cancel").click();
        await waitFor(`${DRAFT_FIELD}:value(Draft Beta)`);
        expect(MockServer.env["test.draft"].browse(1)[0].name).toBe("Draft Acme");
    });

    test("the draft's changes are saved before the app leaves for a record, and back over the breadcrumb it opens the conversation and the draft it left", async () => {
        serveApp({
            conversations: [makeModeConversation(), makeModeConversation({ id: 9, name: "Draft the invoice" })],
        });
        onRpc("test.draft", "web_save", ({ args }) => {
            expect.step(["web_save", args[0], args[1]]);
        });
        await openApp({ mode: MODE });
        await openSidebarConversation(1);
        await waitFor(".o_ai_assistant_title:contains(Draft the invoice)");
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme)`);
        expect.verifySteps([["app_conversations", false], ["app_messages", 9]]);

        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        await openFormView("res.partner", serverState.partnerId);
        await waitFor(".o_form_view");
        expect(".o_ai_assistant_app").toHaveCount(0);
        expect.verifySteps([["web_save", [1], { name: "Draft Acme Edited" }]]);
        await contains(".o_control_panel .breadcrumb-item a").click();
        await waitFor(".o_ai_assistant_title:contains(Draft the invoice)");
        await waitFor(`${DRAFT_FIELD}:value(Draft Acme Edited)`);
        expect(".o_last_breadcrumb_item").toHaveText("Test drafting");
        expect.verifySteps([["app_conversations", 9], ["app_messages", 9]]);
    });
});

describe("on a phone", () => {
    describe.current.tags("mobile");

    function overflowing() {
        const screenRight = window.innerWidth;
        return queryAll(".o_ai_assistant_app *")
            .filter((element) => element.getBoundingClientRect().right > screenRight + 1)
            .map((element) => element.className);
    }

    test("the list and a conversation take the screen in turn, and both fit it", async () => {
        serveApp();
        await openApp();
        expect(".o_ai_assistant_sidebar").toBeVisible();
        expect(".o_ai_assistant_main").not.toBeVisible();
        expect(overflowing()).toEqual([]);

        await contains(".o_ai_assistant_conversation:eq(0) .o_ai_assistant_conversation_open").click();
        await waitFor(".o_ai_assistant_question:contains(Question of 5)");
        expect(".o_ai_assistant_sidebar").not.toBeVisible();
        expect(".o_ai_assistant_question_input").toBeVisible();
        expect(".o_ai_assistant_question_input").not.toBeFocused();
        expect(overflowing()).toEqual([]);

        await contains(".o_ai_assistant_back").click();
        expect(".o_ai_assistant_sidebar").toBeVisible();
        expect(".o_ai_assistant_main").not.toBeVisible();
        expect.verifySteps([["app_conversations", false], "app_reports", ["app_messages", 5]]);
    });

    test("a question failing once Back showed the list is said not sent", async () => {
        expect.errors(1);
        serveApp();
        const heldAsk = Promise.withResolvers();
        onRpc("ai.conversation", "app_ask", async () => {
            expect.step("app_ask");
            await heldAsk.promise;
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        await openApp({ conversation_id: 5 });
        await waitFor(".o_ai_assistant_question:contains(Question of 5)");
        expect.verifySteps([["app_conversations", 5], "app_reports", ["app_messages", 5]]);
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(".o_ai_assistant_back").click();
        expect(".o_ai_assistant_sidebar").toBeVisible();
        heldAsk.resolve();
        await expect.waitForErrors(["The AI Assistant is away."]);
        await waitFor(".o_error_dialog:contains(The AI Assistant is away.)");
        expect(queryAllTexts(".o_notification_content").filter((notice) => notice.startsWith("The question for"))).toEqual(
            [`The question for "${CONVERSATIONS[0].name}" was not sent. Price it.`]
        );
    });

    test("in a mode, a question failing while Back saves the draft is said not sent", async () => {
        expect.errors(1);
        serveApp({ conversations: [makeModeConversation()] });
        const holdSave = serveDraftSaves();
        const heldAsk = Promise.withResolvers();
        onRpc("ai.conversation", "app_ask", async () => {
            expect.step("app_ask");
            await heldAsk.promise;
            throw makeServerError({ message: "The AI Assistant is away." });
        });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(".o_ai_assistant_question:contains(Question of 8)");
        await waitFor(DRAFT_FIELD);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await expect.waitForSteps(["app_ask"]);
        await contains(".o_ai_assistant_show_draft").click();
        await contains(DRAFT_FIELD).edit("Draft Edited", { confirm: "blur" });
        await contains(".o_ai_assistant_draft_toggle .btn:first").click();
        const releaseSave = holdSave();
        await contains(".o_ai_assistant_back").click();
        await expect.waitForSteps([["web_save", { name: "Draft Edited" }]]);
        heldAsk.resolve();
        await expect.waitForErrors(["The AI Assistant is away."]);
        await waitFor(".o_error_dialog:contains(The AI Assistant is away.)");
        expect(queryAllTexts(".o_notification_content").filter((notice) => notice.startsWith("The question for"))).toEqual(
            ['The question for "Draft the order" was not sent. Price it.']
        );
        await contains(".o_error_dialog .modal-footer .btn-primary").click();
        releaseSave();
        await waitFor(".o_ai_assistant_sidebar", { visible: true });
    });

    test("in a mode, the thread and its draft take the screen in turn, and both fit it", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(".o_ai_assistant_question:contains(Question of 8)");
        await waitFor(DRAFT_FIELD);
        expect(".o_ai_assistant_thread").toBeVisible();
        expect(".o_ai_assistant_draft").not.toBeVisible();
        expect(".o_ai_assistant_draft_toggle").toBeVisible();
        expect(overflowing()).toEqual([]);

        await contains(".o_ai_assistant_show_draft").click();
        expect(".o_ai_assistant_draft").toBeVisible();
        expect(".o_ai_assistant_thread").not.toBeVisible();
        expect(DRAFT_FIELD).toHaveValue("Draft Acme");
        expect(overflowing()).toEqual([]);

        await contains(".o_ai_assistant_draft_toggle .btn:first").click();
        expect(".o_ai_assistant_thread").toBeVisible();
        expect(".o_ai_assistant_draft").not.toBeVisible();
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
    });

    test("in a mode, the banner of a draft the tools set over the form's changes fits the screen, and Show loads the draft", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        onRpc("test.draft", "web_save", ({ args }) => expect.step(["web_save", args[1]]));
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(".o_ai_assistant_question:contains(Question of 8)");
        await contains(".o_ai_assistant_show_draft").click();
        await contains(DRAFT_FIELD).edit("Draft Acme Edited", { confirm: false });
        sendDraft(8, 2);
        await waitFor(BANNER, { visible: true });
        expect(SHOW).toBeVisible();
        expect(overflowing()).toEqual([]);

        await contains(SHOW).click();
        await waitFor(`${DRAFT_FIELD}:value(Draft Beta)`, { visible: true });
        expect(".o_ai_assistant_draft_waiting").toHaveCount(0);
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8], ["web_save", { name: "Draft Acme Edited" }]]);
    });

    test("in a mode, a draft that cannot be saved when a question is sent takes the screen, its field to correct", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        serveModeAsk();
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(".o_ai_assistant_question:contains(Question of 8)");
        await contains(".o_ai_assistant_show_draft").click();
        await contains(DRAFT_FIELD).clear({ confirm: false });
        await contains(".o_ai_assistant_draft_toggle .btn:first").click();
        expect(".o_ai_assistant_draft").not.toBeVisible();

        await contains(".o_ai_assistant_question_input").edit("Price it.");
        await contains(".o_ai_assistant_send").click();
        await waitFor(".o_ai_assistant_draft .o_field_invalid[name=name]", { visible: true });
        expect(".o_ai_assistant_thread").not.toBeVisible();
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
    });

    test("in a mode, a draft that cannot be saved when the app would leave it takes the screen, its field to correct", async () => {
        serveApp({ conversations: [makeModeConversation()] });
        await openApp({ mode: MODE, conversation_id: 8 });
        await waitFor(".o_ai_assistant_question:contains(Question of 8)");
        await contains(".o_ai_assistant_show_draft").click();
        await contains(DRAFT_FIELD).clear({ confirm: false });

        const leaves = [
            () => contains(".o_ai_assistant_new_chat").click(),
            () => contains(".o_ai_assistant_back").click(),
            // As the web client's menu or breadcrumbs leave the app: the leave waits on the save.
            () => {
                getService("action").doAction({
                    type: "ir.actions.act_window",
                    res_model: "res.partner",
                    res_id: serverState.partnerId,
                    views: [[false, "form"]],
                });
            },
        ];
        for (const leave of leaves) {
            await contains(".o_ai_assistant_draft_toggle .btn:first").click();
            expect(".o_ai_assistant_draft").not.toBeVisible();
            await leave();
            await waitFor(".o_ai_assistant_draft .o_field_invalid[name=name]", { visible: true });
            expect(".o_ai_assistant_thread").not.toBeVisible();
            expect(".o_ai_assistant_sidebar").not.toBeVisible();
            expect(".o_ai_assistant_title").toHaveText("Draft the order");
        }
        expect.verifySteps([["app_conversations", 8], ["app_messages", 8]]);
    });
});
