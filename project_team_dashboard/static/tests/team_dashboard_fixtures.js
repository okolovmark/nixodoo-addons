/** @odoo-module **/
/** The projects, team members, answers and helpers of the dashboard suites, on a desktop and on a phone. */
import { pick } from "@web/core/utils/objects";
import { TeamDashboardAction } from "@project_team_dashboard/team_dashboard/team_dashboard_action";
import { defineParams, expect, mockDate, mountWithCleanup, onRpc } from "@project_team_dashboard/../tests/helpers";

const { DateTime } = luxon;

export const PROJECTS = [
    { id: 1, name: "Website", key: "WEB" },
    { id: 2, name: "Mobile App", key: false },
];
export const USERS = [
    { id: 9, name: "Boss" },
    { id: 7, name: "Mitchell Admin" },
];
// In the server's own order (by name), which is not the order of the full names.
export const DEPARTMENTS = [
    { id: 5, name: "Backend", complete_name: "Company / R&D / Backend" },
    { id: 3, name: "R&D", complete_name: "Company / R&D" },
    { id: 4, name: "Sales", complete_name: "Company / Sales" },
];
export const THIS_WEEK = { date_start: "2026-11-16", date_end: "2026-11-22" };
export const LAST_WEEK = { date_start: "2026-11-09", date_end: "2026-11-15" };
export const THIS_MONTH = { date_start: "2026-11-01", date_end: "2026-11-30" };
export const LAST_MONTH = { date_start: "2026-10-01", date_end: "2026-10-31" };

export function makeTask(values) {
    return {
        key: "",
        stage_name: "In Progress",
        planned_hours: 0,
        remaining_hours: 0,
        planned_date_end: "",
        is_overdue: false,
        is_subtask: false,
        parent_key: "",
        project_name: "WEB - Website",
        ...values,
    };
}

export function makePayload() {
    return {
        project_name: "Website",
        period_start: THIS_WEEK.date_start,
        period_end: THIS_WEEK.date_end,
        members: [
            {
                user_id: 7,
                user_name: "Mitchell Admin",
                user_avatar_url: "/web/image/res.users/7/avatar_128",
                current_task: makeTask({
                    id: 31,
                    key: "WEB-31",
                    name: "Checkout page",
                    planned_hours: 8,
                    remaining_hours: 2,
                    planned_date_end: "2026-11-18",
                    is_overdue: true,
                }),
                queue: [makeTask({ id: 32, key: "WEB-32", name: "Cart", remaining_hours: 3 })],
                backlog: [
                    makeTask({ id: 33, key: "WEB-33", name: "Search", remaining_hours: 4 }),
                    makeTask({ id: 34, name: "Wishlist", remaining_hours: 1.5 }),
                ],
                other: [],
                total_open_tasks: 4,
                total_planned_hours: 16.5,
                total_remaining_hours: 10.5,
                hours_logged_period: 6.25,
                hours_logged_today: 1,
                estimated_completion: "2026-11-25",
            },
            {
                user_id: false,
                user_name: "Unassigned",
                user_avatar_url: false,
                current_task: false,
                queue: [],
                backlog: [makeTask({ id: 35, key: "WEB-35", name: "Footer", remaining_hours: 2 })],
                other: [],
                total_open_tasks: 1,
                total_planned_hours: 2,
                total_remaining_hours: -1.5,
                hours_logged_period: 0,
                hours_logged_today: 0,
                estimated_completion: false,
            },
        ],
    };
}

/**
 * @param {Object} [options]
 * @param {[number, string]|false} [options.defaultProject] the user's Default Dashboard Project,
 *  among PROJECTS or not
 */
export function serveDirectory({ defaultProject = false } = {}) {
    onRpc("project.project", "search_read", ({ kwargs }) => {
        expect(kwargs.domain).toEqual([]);
        return PROJECTS;
    });
    onRpc("res.users", "search_read", () => USERS);
    onRpc("hr.department", "search_read", ({ kwargs }) => {
        // The mock server orders on any field; the real one refuses the computed complete_name.
        expect(kwargs.order || "").not.toMatch(/complete_name/);
        return DEPARTMENTS;
    });
    onRpc("res.users", "read", ({ args }) => {
        if (!args[1]?.includes("dashboard_default_project_id")) {
            return;
        }
        return [
            {
                id: 7,
                department_id: [3, "Company / R&D"],
                dashboard_default_project_id: defaultProject,
            },
        ];
    });
}

/** Answers the dashboard methods and records each call with the arguments the screen sent. */
export function serveDashboard(answer = makePayload) {
    onRpc(
        "project.project",
        [
            "get_team_dashboard_data",
            "get_team_dashboard_by_manager",
            "get_team_dashboard_by_department",
        ],
        ({ method, args, kwargs }) => {
            const sent = pick(
                kwargs,
                "project_id",
                "user_id",
                "department_id",
                "max_depth",
                "date_start",
                "date_end"
            );
            expect.step({ method, args, ...sent });
            return answer(sent);
        }
    );
}

/**
 * @param {Object} [context] the action's
 * @param {Object} [options]
 * @param {Object} [options.state] the state the action service hands back on a breadcrumb return
 * @param {CallbackRecorder} [options.localState] collects the state the dashboard exports
 */
export function mountDashboard(context = { default_project_id: 1 }, { state, localState } = {}) {
    mockDate("2026-11-19 10:00:00");
    const action = { type: "ir.actions.client", tag: "project_team_dashboard", context };
    return mountWithCleanup(TeamDashboardAction, {
        props: state ? { action, state, className: "" } : { action, className: "" },
        componentEnv: localState ? { __getLocalState__: localState } : {},
    });
}

export function projectCall(values = {}) {
    return { method: "get_team_dashboard_data", args: [], project_id: 1, ...THIS_WEEK, ...values };
}

export function managerCall(values = {}) {
    return {
        method: "get_team_dashboard_by_manager",
        args: [],
        user_id: 7,
        max_depth: 0,
        ...THIS_WEEK,
        ...values,
    };
}

export function departmentCall(values = {}) {
    return {
        method: "get_team_dashboard_by_department",
        args: [],
        department_id: 3,
        ...THIS_WEEK,
        ...values,
    };
}

export const MEMBER = '.o_team_dashboard_member[data-user-id="7"]';
export const UNASSIGNED = '.o_team_dashboard_member[data-user-id="unassigned"]';

/** The weeks of the fixtures start on Monday; the mock server's language starts them on Sunday. */
export function startWeeksOnMonday() {
    defineParams({ lang_parameters: { week_start: 1 } });
}
