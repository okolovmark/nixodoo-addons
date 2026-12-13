/** @odoo-module **/
/** The tasks, answers and helpers of the Gantt suites, on a desktop and on a phone. */
import { Component, useState, xml } from "@odoo/owl";
import { localization } from "@web/core/l10n/localization";
import { DAY_MS, dateToUtc, utcToDate } from "@project_team_dashboard/gantt/gantt_model";
import { GanttView, makeGanttSettings } from "@project_team_dashboard/gantt/gantt_view";
import {
    advanceTime,
    animationFrame,
    drag,
    expect,
    mountWithCleanup,
    onRpc,
    queryAllTexts,
    queryOne,
    waitFor,
} from "@project_team_dashboard/../tests/helpers";

const { DateTime } = luxon;

/**
 * The year and number of the week of `day`, a luxon date, as the axis numbers weeks: the ISO week of the Monday
 * nearest to the first day of its week in the user's language.
 */
export function getLocalYearAndWeek(day) {
    const { weekStart } = localization;
    const start = day.minus({ days: (day.weekday - weekStart + 7) % 7 });
    const daysToMonday = weekStart > 1 && weekStart < 5 ? 1 - weekStart : (8 - weekStart) % 7;
    const monday = start.plus({ days: daysToMonday });
    return { year: monday.weekYear, week: monday.weekNumber };
}

export const PROJECTS = [
    { id: 1, name: "Website", key: "PROJ" },
    { id: 2, name: "Mobile App", key: false },
];

export function makeTask(values) {
    return {
        name: "Task",
        key: "",
        parent_id: false,
        child_ids: [],
        planned_date_start: "2026-11-16 08:00:00",
        planned_date_end: "2026-11-18 17:00:00",
        has_planned_date_start: true,
        has_planned_date_end: true,
        plan_date_start: "2026-11-16",
        plan_date_end: "2026-11-18",
        stage_id: 11,
        stage_name: "In Progress",
        stage_sequence: 2,
        is_closed: false,
        is_overdue: false,
        user_names: "Alice",
        user_list: [{ id: 7, name: "Alice" }],
        progress: 0,
        planned_hours: 0,
        remaining_hours: 0,
        effective_hours: 0,
        depend_on_ids: [],
        depend_on_lags: {},
        task_type: false,
        parent_label: "",
        project_id: 1,
        date_deadline: false,
        can_write: true,
        is_planned_from_subtasks: false,
        is_deadline_only: false,
        baseline_date_start: false,
        baseline_date_end: false,
        baseline_shift_days: false,
        stage_history: [],
        ...values,
    };
}

/** Alice designs, Alice and Bob build after the design, Bob builds the API under the build. */
export function makeTasks() {
    return [
        makeTask({
            id: 1,
            key: "PROJ-1",
            name: "Design",
            planned_hours: 10,
            remaining_hours: 6,
            progress: 40,
            date_deadline: "2026-11-17",
            is_overdue: true,
        }),
        makeTask({
            id: 2,
            key: "PROJ-2",
            name: "Build",
            child_ids: [3],
            planned_date_start: "2026-11-19 08:00:00",
            planned_date_end: "2026-11-25 17:00:00",
            plan_date_start: "2026-11-19",
            plan_date_end: "2026-11-25",
            user_names: "Alice, Bob",
            user_list: [
                { id: 7, name: "Alice" },
                { id: 8, name: "Bob" },
            ],
            depend_on_ids: [1],
            depend_on_lags: { 1: 0 },
        }),
        makeTask({
            id: 3,
            key: "PROJ-3",
            name: "Build API",
            parent_id: 2,
            parent_label: "PROJ-2",
            planned_date_start: "2026-11-20 08:00:00",
            planned_date_end: "2026-11-22 17:00:00",
            plan_date_start: "2026-11-20",
            plan_date_end: "2026-11-22",
            user_names: "Bob",
            user_list: [{ id: 8, name: "Bob" }],
            stage_id: 12,
            stage_name: "Review",
            stage_sequence: 3,
        }),
        makeTask({
            id: 4,
            key: "PROJ-4",
            name: "Launch",
            task_type: "milestone",
            planned_date_start: "2026-11-27 08:00:00",
            planned_date_end: "2026-11-27 08:00:00",
            plan_date_start: "2026-11-27",
            plan_date_end: "2026-11-27",
            user_names: "",
            user_list: [],
        }),
    ];
}

/** Leaves the task its start or end date alone, the other padded by a day as get_gantt_chart_data does. */
export function withOneDate(task, realSide) {
    const [realKey, paddedKey, padding] =
        realSide === "start"
            ? ["planned_date_start", "planned_date_end", DAY_MS]
            : ["planned_date_end", "planned_date_start", -DAY_MS];
    Object.assign(task, {
        [paddedKey]: dateToUtc(utcToDate(task[realKey]).getTime() + padding),
        [`has_${paddedKey}`]: false,
        plan_date_start: false,
        plan_date_end: false,
    });
}

export const CLOSED_TASK = makeTask({
    id: 5,
    key: "PROJ-5",
    name: "Kick-off",
    planned_date_start: "2026-11-10 08:00:00",
    planned_date_end: "2026-11-12 17:00:00",
    stage_id: 13,
    stage_name: "Done",
    stage_sequence: 9,
    is_closed: true,
});

export const UNSCHEDULED_TASK = {
    id: 6,
    key: "PROJ-6",
    name: "Someday",
    stage_name: "In Progress",
    is_closed: false,
    user_names: "",
    planned_hours: 0,
    task_type: false,
};

export function makePayload(values = {}) {
    return {
        tasks: makeTasks(),
        today: "2026-11-18",
        tasks_without_dates: 1,
        user_tz: "Europe/Brussels",
        columns: ["deadline"],
        is_project_manager: true,
        unscheduled: [UNSCHEDULED_TASK],
        ...values,
    };
}

/** Hoot fills the parts a Date constructor leaves out from the mocked clock: give them all. */
export function localDate(year, monthIndex, day) {
    return new Date(year, monthIndex, day, 0, 0, 0, 0);
}

/** The bytes of a downloaded file, read natively: Hoot's Blob mock answers `text()` with its parts. */
export function readBlob(blob) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsText(blob);
    });
}

export function labelTexts() {
    return queryAllTexts(".o_gantt_timeline .vis-labelset .vis-label .o_gantt_label_name");
}

/** Serves the Gantt payload and records each load's keyword arguments. */
export function serveGanttData(loads, payloadFor = () => makePayload()) {
    onRpc("project.project", "get_gantt_chart_data", ({ kwargs }) => {
        loads.push({
            project_ids: kwargs.project_ids,
            show_completed: kwargs.show_completed,
            include_stage_history: kwargs.include_stage_history,
        });
        return payloadFor(kwargs);
    });
}

export async function mountGantt(props = { projectId: 1, projects: PROJECTS }) {
    const gantt = await mountWithCleanup(GanttView, { props });
    await waitFor(".o_gantt_timeline .vis-timeline, .o_gantt_empty_state, .o_gantt_error");
    // vis-timeline redraws on the next frame, and the arrows and columns follow that redraw
    await animationFrame();
    await animationFrame();
    return gantt;
}

/**
 * Takes away vis-timeline's loading screen, which covers the chart until its first range change
 * settles (200 ms) and a redraw follows: what a press lands on is then what the user sees.
 */
export async function showChart(gantt) {
    await advanceTime(200);
    gantt.timeline.redraw();
    await animationFrame();
}

/**
 * Drags a bar by whole days the way a user does, so that vis-timeline itself calls the chart's
 * onMove: the bar is selected first, as vis drags selected items only, and the press lands on what
 * is drawn on top at its point. Given an edge, "left" or "right", drags that edge's resize area,
 * where it overlaps the bar, instead of the bar's middle. Returns the bar's left edge from before
 * the drag and the helper that drops it.
 */
export async function dragBarByDays(gantt, itemId, days, { edge = null } = {}) {
    await showChart(gantt);
    gantt.timeline.setSelection([itemId]);
    await animationFrame();
    const bar = queryOne(`.o_gantt_timeline .vis-item[data-id='${itemId}']`);
    const barRect = bar.getBoundingClientRect();
    const target = queryOne(edge ? `.vis-drag-${edge}` : ".vis-drag-center", { root: bar });
    const targetRect = target.getBoundingClientRect();
    const start = gantt.itemsDataSet.get(itemId).start;
    const toScreen = gantt.timeline.body.util.toScreen;
    const dayWidth = toScreen(new Date(start.getTime() + DAY_MS)) - toScreen(start);
    const from = {
        x: (Math.max(targetRect.left, barRect.left) + Math.min(targetRect.right, barRect.right)) / 2,
        y: targetRect.top + targetRect.height / 2,
    };
    expect(elementAt(from)).toBe(target);
    const { moveTo, drop } = await drag(target, { position: from });
    // the first move only starts vis-timeline's drag: the bar follows the moves after it, from there
    const dragStartX = from.x + Math.sign(days) * 10;
    await moveTo(target, { position: { x: dragStartX, y: from.y } });
    await moveTo(target, { position: { x: dragStartX + days * dayWidth, y: from.y } });
    await animationFrame();
    return { left: barRect.left, drop };
}

export function barLeft(itemId) {
    return queryOne(`.o_gantt_timeline .vis-item[data-id='${itemId}']`).getBoundingClientRect().left;
}

export const GANTT_STYLESHEET = "/project_team_dashboard/static/src/gantt/gantt_view.css";
export const DASHBOARD_STYLESHEET = "/project_team_dashboard/static/src/team_dashboard/team_dashboard_action.css";

/**
 * The style rules of the stylesheets at the given URLs, nested ones included: each is loaded on its
 * own, as the page's bundle mixes this module's rules with every other module's.
 */
export async function styleRulesOf(urls) {
    const styleRules = [];
    const collect = (rules) => {
        for (const rule of rules) {
            if (rule.style) {
                styleRules.push(rule);
            }
            collect(rule.cssRules || []);
        }
    };
    for (const url of urls) {
        const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: url });
        const loaded = new Promise((resolve, reject) => {
            link.onload = resolve;
            link.onerror = () => reject(new Error(`${url} did not load`));
        });
        document.head.append(link);
        try {
            await loaded;
            collect(link.sheet.cssRules);
        } finally {
            link.remove();
        }
    }
    return styleRules;
}

export function centreOf(element) {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
}

/** The element a press at the point lands on: Hoot dispatches to the element it is given, past hit-testing. */
export function elementAt({ x, y }) {
    return document.elementFromPoint(x, y);
}

/** Shows and hides the chart and keeps its settings meanwhile, as the dashboard does. */
export class GanttKeeper extends Component {
    static components = { GanttView };
    static template = xml`
        <GanttView t-if="this.state.isShown" projectId="1" projects="this.projects" settings="this.settings"/>`;

    setup() {
        this.projects = PROJECTS;
        this.settings = useState(makeGanttSettings());
        this.state = useState({ isShown: true });
    }
}
