import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import { beforeEach, describe, expect, mockTimeZone, test } from "@odoo/hoot";
import { queryAll, queryOne } from "@odoo/hoot-dom";
import { animationFrame } from "@odoo/hoot-mock";
import {
    contains,
    makeServerError,
    mockService,
    mountWithCleanup,
    onRpc,
    patchTranslations,
} from "@web/../tests/web_test_helpers";

import { SupportRequestSystray } from "@project_support_request/support_request_systray/support_request_systray";
import { priorityDot, ticketAge } from "@project_support_request/support_request_systray/support_request_utils";

const { DateTime } = luxon;

defineMailModels();

const CONFIG_URL = "/project_support_request/config";
const CREATE_URL = "/project_support_request/create";
const SYSTRAY_URL = "/project_support_request/systray";

beforeEach(() => patchTranslations());

/**
 * Mounts the support item, each of its routes answered by its handler, called with the params of
 * the request; a handler that throws makes the request fail.
 */
async function mountSystray(handlers) {
    mockService("notification", { add: (message) => expect.step(String(message)) });
    mockService("action", {
        doAction: (action) => expect.step(String(action.name || `open ${action.res_model} ${action.res_id}`)),
    });
    for (const [url, handler] of Object.entries(handlers)) {
        onRpc(url, async (request) => {
            const { params } = await request.json();
            try {
                return await handler(params);
            } catch (error) {
                throw makeServerError({ message: error.message });
            }
        });
    }
    return mountWithCleanup(SupportRequestSystray);
}

function routeTicket(id, values = {}) {
    return {
        id,
        key: "",
        name: `Request ${id}`,
        task_type: "bug",
        stage_name: "Backlog",
        priority_level: "1",
        create_date: "2026-11-19 10:00:00.123456",
        sequence: 10,
        ...values,
    };
}

function textsOf(selector) {
    return queryAll(selector).map((element) => element.textContent.trim());
}

describe("priorityDot", () => {
    test("the dot strengthens from Lowest to Highest, each with its label", () => {
        expect(["0", "1", "2", "3", "4"].map(priorityDot)).toEqual([
            { className: "bg-600 opacity-50", label: "Lowest" },
            { className: "bg-600", label: "Low" },
            { className: "bg-info", label: "Medium" },
            { className: "bg-warning", label: "High" },
            { className: "bg-danger", label: "Highest" },
        ]);
    });

    test("a request without a known level gets the Low dot", () => {
        expect([false, "9"].map(priorityDot)).toEqual([priorityDot("1"), priorityDot("1")]);
    });

    test("the labels of the levels read in the user's language", () => {
        patchTranslations({
            project_support_request: {
                Lowest: "Très basse",
                Low: "Basse",
                Medium: "Moyenne",
                High: "Haute",
                Highest: "Très haute",
            },
        });
        expect(["0", "1", "2", "3", "4", "9"].map((level) => priorityDot(level).label)).toEqual([
            "Très basse",
            "Basse",
            "Moyenne",
            "Haute",
            "Très haute",
            "Basse",
        ]);
    });
});

describe("ticketAge", () => {
    test("the create date is read in UTC, whatever the browser's time zone", () => {
        mockTimeZone("Asia/Tokyo");
        const now = DateTime.fromISO("2026-11-19T10:30:00Z");
        expect(ticketAge("2026-11-19 10:00:00", now)).toBe("30m ago");
        expect(ticketAge("2026-11-19 07:15:00", now)).toBe("3h ago");
        expect(ticketAge("2026-11-16 10:30:00", now)).toBe("3d ago");
    });

    test("a create date after the client's clock is 0m ago", () => {
        const now = DateTime.fromISO("2026-11-19T10:30:00Z");
        expect(ticketAge("2026-11-19 10:32:00", now)).toBe("0m ago");
    });

    test("a create date with microseconds reads as one without", () => {
        const now = DateTime.fromISO("2026-11-19T10:30:00Z");
        expect(ticketAge("2026-11-19 07:15:00.123456", now)).toBe("3h ago");
    });

    test("the age reads in the user's language", () => {
        patchTranslations({
            project_support_request: {
                "%sm ago": "il y a %s min",
                "%sh ago": "il y a %s h",
                "%sd ago": "il y a %s j",
            },
        });
        const now = DateTime.fromISO("2026-11-19T10:30:00Z");
        expect(
            ["2026-11-19 10:00:00", "2026-11-19 07:15:00", "2026-11-16 10:30:00"].map((createDate) =>
                ticketAge(createDate, now)
            )
        ).toEqual(["il y a 30 min", "il y a 3 h", "il y a 3 j"]);
    });
});

describe("SupportRequestSystray", () => {
    test("its notifications and the closed requests action read in the user's language", async () => {
        patchTranslations({
            project_support_request: {
                "Closed Support Requests": "Demandes d'assistance closes",
                "Please enter a title for the support request.": "Saisissez un titre.",
                "No active project develops this Odoo: a Settings administrator ticks Develops This Odoo on the AI-driven project that develops it, or restores the archived one that carries it.":
                    "Aucun projet actif ne développe cet Odoo.",
                "Error opening closed support requests": "Erreur à l'ouverture des demandes closes",
                "Error creating the support request": "Erreur à la création de la demande",
                "Error loading support requests": "Erreur au chargement des demandes",
            },
        });
        let supportProjectId = 7;
        let failingUrl = null;
        const answer = (url, value) => () => {
            if (url === failingUrl) {
                throw new Error("The server is down.");
            }
            return value();
        };
        const systray = await mountSystray({
            [CONFIG_URL]: answer(CONFIG_URL, () => ({ project_id: supportProjectId, uid: 2, task_types: [] })),
            [CREATE_URL]: answer(CREATE_URL, () => ({ ticket_id: 42 })),
            [SYSTRAY_URL]: answer(SYSTRAY_URL, () => ({
                configured: true,
                bugs_count: 0,
                others_count: 0,
                tickets: [],
                total: 0,
            })),
        });

        await systray.onViewClosedClick();
        await systray.onSubmitCreate();
        supportProjectId = false;
        await systray.onViewClosedClick();
        failingUrl = CONFIG_URL;
        await systray.onViewClosedClick();
        failingUrl = CREATE_URL;
        systray.state.createName = "A request";
        await systray.onSubmitCreate();
        failingUrl = SYSTRAY_URL;
        await systray.onShowMore();

        expect.verifySteps([
            "Demandes d'assistance closes",
            "Saisissez un titre.",
            "Aucun projet actif ne développe cet Odoo.",
            "Erreur à l'ouverture des demandes closes",
            "Erreur à la création de la demande",
            "Erreur au chargement des demandes",
        ]);
    });

    test("the priority dot of a request is titled in the user's language", async () => {
        patchTranslations({ project_support_request: { "Priority: %s": "Priorité : %s", Highest: "Très haute" } });
        const ticket = routeTicket(1, { priority_level: "4" });
        const systray = await mountSystray({
            [CONFIG_URL]: () => ({ project_id: 7, uid: 2, task_types: [] }),
            [SYSTRAY_URL]: () => ({ configured: true, bugs_count: 1, others_count: 0, tickets: [ticket], total: 1 }),
        });

        systray.state.isOpen = true;
        await animationFrame();

        const dot = queryOne(".o_requests_priority_dot");
        expect([dot.getAttribute("title"), dot.getAttribute("aria-label")]).toEqual([
            "Priorité : Très haute",
            "Priorité : Très haute",
        ]);
    });

    test("the panel shows the counts, the requests and the task types the routes send", async () => {
        const tickets = [1, 2, 3, 4, 5, 6, 7].map((id) => routeTicket(id));
        const systray = await mountSystray({
            [CONFIG_URL]: () => ({
                project_id: 7,
                uid: 2,
                task_types: [
                    { value: "bug", label: "Bug" },
                    { value: "feature", label: "Feature" },
                ],
            }),
            [SYSTRAY_URL]: (params) => ({
                configured: true,
                bugs_count: tickets.length,
                others_count: 2,
                tickets: params.limit === 0 ? tickets : tickets.slice(0, 5),
                total: tickets.length,
            }),
        });

        systray.state.isOpen = true;
        await animationFrame();
        expect(textsOf(".o_odoo_requests_badge, .o_requests_tab .badge")).toEqual(["9", "7", "2"]);
        expect(textsOf(".o_odoo_requests_ticket_item strong")).toEqual([
            "Request 1",
            "Request 2",
            "Request 3",
            "Request 4",
            "Request 5",
        ]);
        expect(textsOf(".o_odoo_requests_ticket_list a")).toEqual(["View more (2 more)"]);

        tickets.push(routeTicket(8, { name: "Filed meanwhile" }));
        await systray.onShowMore();
        await animationFrame();
        expect([textsOf(".o_odoo_requests_ticket_item strong").at(-1), textsOf(".o_odoo_requests_ticket_list a")]).toEqual(
            ["Filed meanwhile", []],
            { message: "View more lists every request and goes away" }
        );

        systray.onShowCreateForm();
        await animationFrame();
        expect(textsOf(".o_odoo_requests_dropdown option")).toEqual(["Bug", "Feature"]);
    });

    test("a request is filed with the type its form shows", async () => {
        const systray = await mountSystray({
            [CONFIG_URL]: () => ({
                project_id: 7,
                uid: 2,
                task_types: [
                    { value: "bug", label: "Bug" },
                    { value: "improvement", label: "Improvement" },
                    { value: "feature", label: "Feature" },
                ],
            }),
            [CREATE_URL]: (params) => {
                expect.step(`${params.task_type} filed`);
                return { ticket_id: 42 };
            },
            [SYSTRAY_URL]: () => ({ configured: true, bugs_count: 0, others_count: 0, tickets: [], total: 0 }),
        });

        async function fileRequest(pickedType) {
            systray.state.isOpen = true;
            systray.onShowCreateForm();
            await animationFrame();
            if (pickedType) {
                await contains(".o_odoo_requests_dropdown select").select(pickedType);
            }
            expect.step(textsOf(".o_odoo_requests_dropdown option:checked").join());
            systray.state.createName = "A request";
            await systray.onSubmitCreate();
        }

        await fileRequest();
        await systray.onSwitchTab("others");
        await fileRequest();
        await fileRequest("feature");

        expect.verifySteps([
            "Bug",
            "bug filed",
            "open project.task 42",
            "Improvement",
            "improvement filed",
            "open project.task 42",
            "Feature",
            "feature filed",
            "open project.task 42",
        ]);
    });
});
