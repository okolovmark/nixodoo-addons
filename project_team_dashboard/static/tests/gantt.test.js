import { before, beforeEach, describe, expect, test } from "@odoo/hoot";
import {
    click,
    drag,
    edit,
    hover,
    manuallyDispatchProgrammaticEvent,
    pointerDown,
    pointerUp,
    press,
    queryAll,
    queryAllTexts,
    queryFirst,
    queryOne,
    resize,
    waitFor,
} from "@odoo/hoot-dom";
import { advanceTime, animationFrame, mockDate, mockTimeZone, mockTouch } from "@odoo/hoot-mock";
import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import { Component, proxy, xml } from "@odoo/owl";
import {
    allowTranslations,
    contains,
    defineParams,
    makeServerError,
    mockService,
    mountWithCleanup,
    onRpc,
    patchTranslations,
    patchWithCleanup,
    serverState,
} from "@web/../tests/web_test_helpers";
import { getLocalYearAndWeek } from "@web/core/l10n/dates";
import { localization } from "@web/core/l10n/localization";
import { downloadFile } from "@web/core/network/download";

import {
    DAY_MS,
    activeColumns,
    analyzeDependencies,
    assignStageColors,
    buildGanttModel,
    buildStageHistoryRows,
    buildTaskTree,
    dateToUtc,
    elbowPath,
    filterTasksByFacets,
    findBarOverlaps,
    findGanttTasks,
    ganttBarRules,
    ganttPanBounds,
    groupTasksByStage,
    isAncestorPair,
    localDayLabel,
    outsideParentOf,
    searchValues,
    shiftByWholeDays,
    shiftGanttWindow,
    shownColumnsWidth,
    sidebarMaxWidth,
    stageHistorySpan,
    utcToDate,
    weekStartMoment,
} from "@project_team_dashboard/gantt/gantt_model";
import { GanttView, makeGanttSettings } from "@project_team_dashboard/gantt/gantt_view";
import { visTimeline } from "@project_team_dashboard/gantt/vis_timeline";

const { DateTime } = luxon;

defineMailModels();

const PROJECTS = [
    { id: 1, name: "Website", key: "PROJ" },
    { id: 2, name: "Mobile App", key: false },
];

function makeTask(values) {
    return {
        name: "Task",
        key: "",
        parent_id: false,
        child_ids: [],
        planned_date_start: "2026-11-16 08:00:00",
        planned_date_end: "2026-11-18 17:00:00",
        has_planned_date_start: true,
        has_planned_date_end: true,
        stage_id: 11,
        stage_name: "In Progress",
        stage_sequence: 2,
        is_closed: false,
        is_overdue: false,
        user_names: "Alice",
        user_list: [{ id: 7, name: "Alice" }],
        planned_day_start: "2026-11-16",
        planned_day_end: "2026-11-18",
        priority_label: "High",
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
function makeTasks() {
    return [
        makeTask({
            id: 1,
            key: "PROJ-1",
            name: "Design",
            planned_hours: 10,
            remaining_hours: 6,
            progress: 40,
            planned_day_end: "2026-11-17",
            is_overdue: true,
        }),
        makeTask({
            id: 2,
            key: "PROJ-2",
            name: "Build",
            child_ids: [3],
            planned_date_start: "2026-11-19 08:00:00",
            planned_date_end: "2026-11-25 17:00:00",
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
            user_names: "",
            user_list: [],
        }),
    ];
}

/** Leaves the task its start or end date alone, the other padded by a day as get_gantt_chart_data does. */
function withOneDate(task, realSide) {
    const [realKey, paddedKey, padding] =
        realSide === "start"
            ? ["planned_date_start", "planned_date_end", DAY_MS]
            : ["planned_date_end", "planned_date_start", -DAY_MS];
    Object.assign(task, {
        [paddedKey]: dateToUtc(utcToDate(task[realKey]).getTime() + padding),
        [`has_${paddedKey}`]: false,
    });
}

const CLOSED_TASK = makeTask({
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

const UNSCHEDULED_TASK = {
    id: 6,
    key: "PROJ-6",
    name: "Someday",
    stage_name: "In Progress",
    is_closed: false,
    user_names: "",
    planned_hours: 0,
    task_type: false,
};

function makePayload(values = {}) {
    return {
        tasks: makeTasks(),
        today: "2026-11-18",
        tasks_without_dates: 1,
        user_tz: "Europe/Brussels",
        columns: ["end"],
        is_project_manager: true,
        unscheduled: [UNSCHEDULED_TASK],
        ...values,
    };
}

/** The shades of single rows: [row id, start, end], as the server stores them. */
function rowShades(model) {
    return [...model.timeOffRows].flatMap(([rowId, periods]) =>
        periods.map(({ start, end }) => [rowId, dateToUtc(start), dateToUtc(end)])
    );
}

/** Hoot fills the parts a Date constructor leaves out from the mocked clock: give them all. */
function localDate(year, monthIndex, day, hour = 0) {
    return new Date(year, monthIndex, day, hour, 0, 0, 0);
}

/** The bytes of a downloaded file, read natively: Hoot's Blob mock answers `text()` with its parts. */
function readBlob(blob) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsText(blob);
    });
}

function labelTexts() {
    return queryAllTexts(".o_gantt_timeline .vis-labelset .vis-label .o_gantt_label_name");
}

/** Serves the Gantt payload and records each load's keyword arguments. */
function serveGanttData(loads, payloadFor = () => makePayload()) {
    onRpc("project.project", "get_gantt_chart_data", ({ kwargs }) => {
        loads.push({
            project_ids: kwargs.project_ids,
            show_completed: kwargs.show_completed,
            include_stage_history: kwargs.include_stage_history,
        });
        return payloadFor(kwargs);
    });
}

async function mountGantt(props = { projectId: 1, projects: PROJECTS }) {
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
async function showChart(gantt) {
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
async function dragBarByDays(gantt, itemId, days, { edge = null } = {}) {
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

function barLeft(itemId) {
    return queryOne(`.o_gantt_timeline .vis-item[data-id='${itemId}']`).getBoundingClientRect().left;
}

const GANTT_STYLESHEET = "/project_team_dashboard/static/src/gantt/gantt_view.css";
const DASHBOARD_STYLESHEET = "/project_team_dashboard/static/src/team_dashboard/team_dashboard_action.css";

/**
 * The style rules of the stylesheets at the given URLs, nested ones included: each is loaded on its
 * own, as the page's bundle mixes this module's rules with every other module's.
 */
async function styleRulesOf(urls) {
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

function centreOf(element) {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
}

/** The element a press at the point lands on: Hoot dispatches to the element it is given, past hit-testing. */
function elementAt({ x, y }) {
    return document.elementFromPoint(x, y);
}

/** Shows and hides the chart and keeps its settings meanwhile, as the dashboard does. */
class GanttKeeper extends Component {
    static components = { GanttView };
    static template = xml`
        <GanttView t-if="this.state.isShown" projectId="1" projects="this.projects" settings="this.settings"/>`;

    setup() {
        this.projects = PROJECTS;
        this.settings = proxy(makeGanttSettings());
        this.state = proxy({ isShown: true });
    }
}

describe.tags("desktop");
describe("gantt model", () => {
    beforeEach(() => {
        allowTranslations();
        mockDate("2026-11-18 10:00:00", 1);
    });

    test("the week scale moves the window by one month, the month scale by three", () => {
        // months are counted on luxon's clock, whose zone Hoot mocks, and not on the browser's
        const midnight = (month, day) => DateTime.local(2026, month, day).toJSDate();
        let shifted = shiftGanttWindow(midnight(7, 1), midnight(9, 15), "week", 1);
        expect(shifted.start.getTime()).toBe(midnight(8, 1).getTime());
        expect(shifted.end.getTime()).toBe(midnight(10, 15).getTime());
        shifted = shiftGanttWindow(midnight(7, 1), midnight(9, 15), "month", -1);
        expect(shifted.start.getTime()).toBe(midnight(4, 1).getTime());
        expect(shifted.end.getTime()).toBe(midnight(6, 15).getTime());
    });

    test("the day scale moves the window by one week", () => {
        const shifted = shiftGanttWindow(localDate(2026, 6, 1), localDate(2026, 6, 15), "day", 1);
        expect(shifted.start.getTime()).toBe(localDate(2026, 6, 8).getTime());
        expect(shifted.end.getTime()).toBe(localDate(2026, 6, 22).getTime());
    });

    test("the chart can be panned a year beyond the tasks", () => {
        const bounds = ganttPanBounds(localDate(2026, 6, 1), localDate(2026, 8, 15));
        expect(bounds.min.getTime()).toBe(localDate(2025, 6, 1).getTime());
        expect(bounds.max.getTime()).toBe(localDate(2027, 8, 15).getTime());
    });

    test("stages follow their sequence and tasks their start", () => {
        const stages = groupTasksByStage([
            { id: 1, stage_id: 43, stage_name: "Development", stage_sequence: 35, planned_date_start: "2026-08-10 00:00:00" },
            { id: 2, stage_id: 41, stage_name: "Backlog", stage_sequence: 4, planned_date_start: "2026-08-01 00:00:00" },
            { id: 3, stage_id: 43, stage_name: "Development", stage_sequence: 35, planned_date_start: "2026-08-02 00:00:00" },
            { id: 4, stage_id: false, stage_name: "", planned_date_start: "2026-07-01 00:00:00" },
        ]);
        expect(stages.map((stage) => stage.name)).toEqual(["Backlog", "Development", "No Stage"]);
        expect(stages[1].tasks.map((task) => task.id)).toEqual([3, 1]);
        expect(stages[2].tasks.map((task) => task.id)).toEqual([4]);
    });

    test("sub-tasks nest under their parent at every depth", () => {
        const rows = buildTaskTree([
            { id: 1, parent_id: false },
            { id: 4, parent_id: false },
            { id: 3, parent_id: 2 },
            { id: 2, parent_id: 1 },
        ]);
        expect(rows.map((row) => [row.task.id, row.depth, row.childIds, row.outsideParentId])).toEqual([
            [1, 0, [2], false],
            [2, 1, [3], false],
            [3, 2, [], false],
            [4, 0, [], false],
        ]);
    });

    test("a sub-task whose parent is outside the group is a root naming its parent", () => {
        const rows = buildTaskTree([
            { id: 5, parent_id: 9 },
            { id: 6, parent_id: 5 },
        ]);
        expect(rows.map((row) => [row.task.id, row.depth, row.childIds, row.outsideParentId])).toEqual([
            [5, 0, [6], 9],
            [6, 1, [], false],
        ]);
    });

    test("siblings keep the group's order and a parent cycle lists each task once", () => {
        const rows = buildTaskTree([
            { id: 1, parent_id: false },
            { id: 8, parent_id: 1 },
            { id: 7, parent_id: 1 },
        ]);
        expect(rows[0].childIds).toEqual([8, 7]);
        expect(rows.map((row) => row.task.id)).toEqual([1, 8, 7]);
        const cycle = buildTaskTree([
            { id: 1, parent_id: 2 },
            { id: 2, parent_id: 1 },
        ]);
        expect(cycle.map((row) => row.task.id).sort()).toEqual([1, 2]);
    });

    test("a root names its parent from another group, or a hidden parent by its label", () => {
        const taskMap = { 1: { id: 1, key: "PROJ-1" }, 6: { id: 6, key: "", name: "Unkeyed parent" } };
        const row = (task, depth, outsideParentId) => ({ task, depth, outsideParentId });
        expect(outsideParentOf(row({ id: 2, parent_id: 1, parent_label: "PROJ-1" }, 0, 1), taskMap)).toBe("PROJ-1");
        expect(outsideParentOf(row({ id: 7, parent_id: 6, parent_label: "Unkeyed parent" }, 0, 6), taskMap)).toBe(
            "Unkeyed parent"
        );
        expect(outsideParentOf(row({ id: 3, parent_id: false, parent_label: "PROJ-13" }, 0, false), taskMap)).toBe(
            "PROJ-13"
        );
        expect(outsideParentOf(row({ id: 4, parent_id: false, parent_label: "" }, 0, false), taskMap)).toBe(null);
        expect(outsideParentOf(row({ id: 5, parent_id: 1, parent_label: "PROJ-1" }, 1, false), taskMap)).toBe(null);
    });

    test("a parent covering its sub-tasks is not an overlap, unrelated tasks are, with the tasks they overlap", () => {
        const taskMap = {
            1: { id: 1, parent_id: false },
            2: { id: 2, parent_id: 1 },
            3: { id: 3, parent_id: 2 },
            4: { id: 4, parent_id: false },
        };
        expect(isAncestorPair(taskMap, 3, 1)).toBe(true);
        expect(isAncestorPair(taskMap, 3, 4)).toBe(false);
        const family = [
            { id: "p", taskId: 1, start: "2026-03-01", end: "2026-03-20" },
            { id: "c", taskId: 2, start: "2026-03-02", end: "2026-03-05" },
            { id: "g", taskId: 3, start: "2026-03-03", end: "2026-03-04" },
        ];
        expect(findBarOverlaps(family, taskMap).size).toBe(0);
        const withStranger = [...family, { id: "o", taskId: 4, start: "2026-03-04", end: "2026-03-06" }];
        expect(Object.fromEntries(findBarOverlaps(withStranger, taskMap))).toEqual({ p: [4], c: [4], o: [1, 2] });
        const touching = [
            { id: "a", taskId: 1, start: "2026-03-01", end: "2026-03-05" },
            { id: "b", taskId: 4, start: "2026-03-05", end: "2026-03-08" },
        ];
        expect(findBarOverlaps(touching, taskMap).size).toBe(0);
    });

    test("a milestone is a point unless sub-task rows give it a length", () => {
        const milestone = {
            task_type: "milestone",
            planned_date_start: "2026-03-01 09:00:00",
            planned_date_end: "2026-03-06 18:00:00",
        };
        expect(ganttBarRules(milestone, true).isPoint).toBe(false);
        expect(ganttBarRules(milestone, false).isPoint).toBe(true);
        expect(ganttBarRules({ ...milestone, planned_date_end: milestone.planned_date_start }, true).isPoint).toBe(true);
    });

    test("dates rolled up from sub-tasks or a deadline alone cannot be dragged", () => {
        const task = { can_write: true, planned_date_start: "2026-03-01", planned_date_end: "2026-03-02" };
        expect(ganttBarRules(task, false).canDrag).toBe(true);
        expect(ganttBarRules({ ...task, is_planned_from_subtasks: true }, true).canDrag).toBe(false);
        expect(ganttBarRules({ can_write: true, is_deadline_only: true }, false).canDrag).toBe(false);
        expect(ganttBarRules({ ...task, can_write: false }, false).canDrag).toBe(false);
    });

    test("each open stage gets its own colour and closed stages are grey", () => {
        const colors = assignStageColors([
            { id: 1, stage_id: 41, stage_name: "Backlog", stage_sequence: 4, is_closed: false },
            { id: 2, stage_id: 43, stage_name: "Development", stage_sequence: 35, is_closed: false },
            { id: 3, stage_id: 45, stage_name: "Delivered", stage_sequence: 54, is_closed: true },
            { id: 4, stage_id: 42, stage_name: "Specifications", stage_sequence: 1, is_closed: false },
        ]);
        expect(colors.map((color) => color.name)).toEqual(["Specifications", "Backlog", "Development", "Delivered"]);
        const solids = colors.map((color) => color.solid);
        expect(new Set(solids.slice(0, 3)).size).toBe(3);
        expect(solids[3]).toBe("#aab7b8");
        expect(colors[0].light).toBe("rgba(142,124,195,0.3)");
    });

    test("an arrow reaches a later successor by one step down, an earlier one around the gap", () => {
        expect(elbowPath(100, 20, 200, 60)).toBe("M100,20 H110 V60 H200");
        expect(elbowPath(100, 20, 105, 60)).toBe("M100,20 H110 V40 H95 V60 H105");
    });

    test("right to left, an arrow leaves leftwards and goes round a successor that starts further right", () => {
        expect(elbowPath(200, 20, 100, 60, true)).toBe("M200,20 H190 V60 H100");
        expect(elbowPath(200, 20, 195, 60, true)).toBe("M200,20 H190 V40 H205 V60 H195");
    });

    test("each stage visit is a row chained to the next one, one day wide at least", () => {
        const history = buildStageHistoryRows({
            id: 7,
            stage_history: [
                { stage_id: false, stage_name: "Retired", is_closed: false, start: "2026-09-17 02:00:00", end: "2026-09-17 02:47:00" },
                { stage_id: 43, stage_name: "Development", is_closed: false, start: "2026-09-19 02:46:00", end: "2026-09-25 09:00:00" },
                { stage_id: 45, stage_name: "Done", is_closed: true, start: "2026-09-30 23:30:00", end: "2026-09-30 23:30:00" },
            ],
        });
        expect(history.rows.map((row) => row.id)).toEqual(["sh_7_0", "sh_7_1", "sh_7_2"]);
        expect(history.rows.map((row) => row.stageId)).toEqual([0, 43, 45]);
        expect(history.rows[0].end).toBe("2026-09-18 02:00:00");
        expect(history.rows[0].visitEnd).toBe("2026-09-17 02:47:00");
        expect(history.rows[1].end).toBe("2026-09-25 09:00:00");
        expect(history.rows[2].isClosed).toBe(true);
        expect(history.edges).toEqual([
            { from: "sh_7_0", to: "sh_7_1" },
            { from: "sh_7_1", to: "sh_7_2" },
        ]);
        expect(buildStageHistoryRows({ id: 3 })).toEqual({ rows: [], edges: [] });
        expect(buildStageHistoryRows({ id: 7, stage_history: history.rows.slice(0, 1) }, 5).rows[0].id).toBe("sh_5_7_0");
    });

    test("the stage summary spans the visits, one day at least", () => {
        expect(
            stageHistorySpan({
                stage_history: [
                    { stage_id: 1, start: "2026-08-27 03:24:39", end: "2026-09-02 10:00:00" },
                    { stage_id: 2, start: "2026-09-02 10:00:00", end: "2026-10-14 08:00:00" },
                ],
            })
        ).toEqual({ start: "2026-08-27 03:24:39", end: "2026-10-14 08:00:00" });
        const short = stageHistorySpan({ stage_history: [{ stage_id: 1, start: "2026-09-07 09:48:17", end: "2026-09-07 09:50:00" }] });
        expect(short.end).toBe("2026-09-08 09:48:17");
        expect(stageHistorySpan({})).toBe(null);
    });

    test("go-to-task ranks a key match above a name match, capped at eight", () => {
        const tasks = [
            { id: 1, key: "PROJ-20", name: "Fix PROJ-1684 regression" },
            { id: 2, key: "PROJ-1684", name: "Gantt improvements" },
            { id: 3, key: "PROJ-16841", name: "Other" },
            { id: 4, key: "PROJ-5", name: "Unrelated" },
        ];
        expect(findGanttTasks(tasks, " proj-1684 ").map((task) => task.id)).toEqual([2, 3, 1]);
        const named = [
            { id: 1, key: "", name: "Export the gantt" },
            { id: 2, key: false, name: "Gantt paging" },
        ];
        expect(findGanttTasks(named, "gantt").map((task) => task.id)).toEqual([2, 1]);
        const many = Array.from({ length: 12 }, (_, index) => ({ id: index, key: `T-${index}`, name: "Task" }));
        expect(findGanttTasks(many, "  ")).toEqual([]);
        expect(findGanttTasks(many, "task")).toHaveLength(8);
    });

    test("facets keep the matches alone, values are split per person", () => {
        const tasks = makeTasks();
        const shown = filterTasksByFacets(tasks, [{ field: "user_names", value: "bob" }]);
        expect(shown.map((task) => task.id)).toEqual([2, 3]);
        expect(filterTasksByFacets(tasks, [{ field: "key", value: "PROJ-3" }]).map((task) => task.id)).toEqual([3]);
        expect(searchValues(tasks, "user_names")).toEqual(["Alice", "Bob"]);
        expect(searchValues(tasks, "task_type")).toEqual(["milestone"]);
    });

    test("a successor starting before the first day the server lets it start on is violated", () => {
        const tasks = makeTasks();
        tasks[1].planned_day_start = "2026-11-19";
        expect(analyzeDependencies(tasks).edges).toEqual({ "1_2": { lag: 0, violated: false } });
        tasks[1].depend_on_min_days = { 1: "2026-11-19" };
        expect(analyzeDependencies(tasks).edges).toEqual({ "1_2": { lag: 0, violated: false } });
        Object.assign(tasks[1], { depend_on_lags: { 1: 2 }, depend_on_min_days: { 1: "2026-11-20" } });
        expect(analyzeDependencies(tasks).edges).toEqual({ "1_2": { lag: 2, violated: true } });
    });

    test("time off is a shade in the rows of the person, or of the task when none of its people works", () => {
        const leave = ["2026-11-20 00:00:00", "2026-11-21 00:00:00"];
        const payload = makePayload({ unscheduled: [], time_off: { user_7: [leave], people_7: [leave], people_7_8: [] } });
        payload.tasks[0].time_off = "people_7";
        payload.tasks[1].time_off = "people_7_8";
        const shadesOf = (groupBy) => rowShades(buildGanttModel(payload, { groupBy, facets: [], columns: [] }));
        // Alice, 7, has two rows; her task shared with Bob is no time off grouped by task
        expect(shadesOf("user")).toEqual([
            ["ut_7_1", ...leave],
            ["ut_7_2", ...leave],
        ]);
        expect(shadesOf("task")).toEqual([["t_1", ...leave]]);
    });

    test("time off every row has is one shade across the chart, and the chart's range stays the tasks'", () => {
        const holiday = ["2027-11-01 00:00:00", "2027-11-02 00:00:00"];
        const leave = ["2026-11-20 00:00:00", "2026-11-21 00:00:00"];
        const payload = makePayload({ unscheduled: [], time_off: { people_7: [leave, holiday], people_8: [holiday] } });
        const plainRange = buildGanttModel(payload, { groupBy: "task", facets: [], columns: [] }).range;
        for (const task of payload.tasks) {
            task.time_off = task.id === 1 ? "people_7" : "people_8";
        }
        const model = buildGanttModel(payload, { groupBy: "task", facets: [], columns: [] });
        const shades = model.items.filter((item) => item.type === "background");
        expect(shades.map((shade) => [shade.group, dateToUtc(shade.start), dateToUtc(shade.end)])).toEqual([
            [undefined, ...holiday],
        ]);
        expect(rowShades(model)).toEqual([["t_1", ...leave]]);
        expect(model.range).toEqual(plainRange);
        expect(model.hasTimeOff).toBe(true);
    });

    test("the time off of single rows adds no item to the chart, and the rows of a person share it", () => {
        const days = [...Array(28).keys()].map((index) => `2026-11-${String(index + 1).padStart(2, "0")}`);
        const leaves = days.map((day) => [`${day} 08:00:00`, `${day} 17:00:00`]);
        const modelWith = (timeOff) =>
            buildGanttModel(makePayload({ time_off: { user_7: timeOff } }), { groupBy: "user", facets: [], columns: [] });
        const model = modelWith(leaves);
        expect(model.items).toHaveLength(modelWith([]).items.length);
        expect([...model.timeOffRows.keys()]).toEqual(["ut_7_1", "ut_7_2"]);
        expect(model.timeOffRows.get("ut_7_1")).toHaveLength(28);
        expect(model.timeOffRows.get("ut_7_2")).toBe(model.timeOffRows.get("ut_7_1"));
        expect(model.hasTimeOff).toBe(true);
        expect(modelWith([]).hasTimeOff).toBe(false);
    });

    test("the grouping column is never shown and columns give way to narrow charts", () => {
        const activeKeys = (columnKeys, groupBy) => activeColumns(columnKeys, groupBy).map((column) => column.key);
        expect(activeKeys(["assignees", "end"], "user")).toEqual(["priority", "end"]);
        expect(activeKeys(["assignees", "stage"], "task")).toEqual(["priority", "assignees", "stage"]);
        const columns = activeColumns(["end", "planned_hours"], "task");
        expect(shownColumnsWidth(columns, 1200)).toBe(228);
        expect(shownColumnsWidth(columns, 400)).toBe(0);
    });

    test("the name sidebar takes a quarter of the chart, the names' minimum on a phone, 60% at most", () => {
        expect(sidebarMaxWidth(1200, 174)).toBe(474);
        expect(sidebarMaxWidth(360, 0)).toBe(140);
        expect(sidebarMaxWidth(200, 0)).toBe(120);
    });

    test("stored UTC datetimes are read and written as instants, shown as the local day", () => {
        mockTimeZone(-5);
        expect(utcToDate("2026-11-17 02:00:00").getTime()).toBe(Date.UTC(2026, 10, 17, 2));
        expect(dateToUtc(new Date(Date.UTC(2026, 10, 17, 2)))).toBe("2026-11-17 02:00:00");
        expect(dateToUtc(utcToDate("2026-11-12 01:00:00"))).toBe("2026-11-12 01:00:00");
        expect(localDayLabel("2026-11-17 02:00:00")).toBe("Nov 16");
    });

    test("a drag moves by whole days and keeps the time of day", () => {
        mockTimeZone(1);
        const original = utcToDate("2026-11-16 08:00:00");
        const dropped = new Date(original.getTime() + 2 * DAY_MS + 5 * 3600 * 1000);
        expect(dateToUtc(shiftByWholeDays(original, dropped))).toBe("2026-11-18 08:00:00");
        expect(dateToUtc(shiftByWholeDays(original, new Date(original.getTime() - 0.4 * DAY_MS)))).toBe(
            "2026-11-16 08:00:00"
        );
    });

    test("grouped by assignee, each person's tasks form a tree and a shared task is in both", () => {
        const model = buildGanttModel(makePayload(), { groupBy: "user", facets: [], columns: ["end"] });
        const byId = Object.fromEntries(model.groups.map((group) => [group.id, group]));
        expect(model.groups.map((group) => group.id)).toEqual([
            "user_7",
            "ut_7_1",
            "ut_7_2",
            "user_8",
            "ut_8_2",
            "ut_8_3",
            "user_unassigned",
            "ut_0_4",
            "unscheduled",
            "us_6",
        ]);
        expect(byId.user_7.nestedGroups).toEqual(["ut_7_1", "ut_7_2"]);
        expect(byId.user_8.nestedGroups).toEqual(["ut_8_2"]);
        expect(byId.ut_8_2.nestedGroups).toEqual(["ut_8_3"]);
        expect(byId.ut_8_3.label.isNestedLeaf).toBe(true);
        expect(byId.ut_8_2.label.isNestedLeaf).toBe(false);
        expect(byId.unscheduled.showNested).toBe(false);
        expect(byId.ut_7_1.label.cells).toEqual([
            { key: "priority", text: "High", title: "Priority: High", width: 64, isNumeric: false, isOverdue: false },
            {
                key: "end",
                text: "Nov 17",
                title: "End: Nov 17",
                width: 80,
                isNumeric: false,
                isOverdue: true,
            },
        ]);
        expect(model.edges).toEqual([{ pred: 1, succ: 2, from: "ut_7_1", to: "ut_7_2" }]);
        const milestone = model.items.find((item) => item.id === "ut_0_4");
        expect(milestone.type).toBe("point");
        expect(milestone.view.kind).toBe("milestone");
        const design = model.items.find((item) => item.id === "ut_7_1");
        expect(design.className).toInclude("gantt-overdue");
        expect(design.view).toEqual({ kind: "bar", progress: 40, showProgress: true, canLink: true });
    });

    test("grouped by task or stage, sub-tasks nest under their parent", () => {
        const byTask = buildGanttModel(makePayload({ unscheduled: [] }), { groupBy: "task", facets: [], columns: [] });
        expect(byTask.groups.map((group) => group.id)).toEqual(["t_1", "t_2", "t_3", "t_4"]);
        expect(byTask.groups[1].nestedGroups).toEqual(["t_3"]);
        expect(byTask.edges).toEqual([{ pred: 1, succ: 2, from: "t_1", to: "t_2" }]);
        const byStage = buildGanttModel(makePayload({ unscheduled: [] }), { groupBy: "stage", facets: [], columns: [] });
        expect(byStage.groups.filter((group) => group.label.kind === "stage").map((group) => group.label)).toEqual([
            { kind: "stage", name: "In Progress", count: 3 },
            { kind: "stage", name: "Review", count: 1 },
        ]);
        const review = byStage.groups.find((group) => group.id === "t_3");
        expect(review.label.outsideParentLabel).toBe("PROJ-2");
    });

    test("a deadline-only task is a point on its local deadline day", () => {
        mockTimeZone(1);
        const task = makeTask({
            id: 9,
            name: "Report",
            is_deadline_only: true,
            date_deadline: "2026-11-20",
            planned_date_start: "2026-11-20 00:00:00",
            planned_date_end: "2026-11-20 00:00:00",
        });
        const model = buildGanttModel(makePayload({ tasks: [task], unscheduled: [] }), { groupBy: "task", facets: [], columns: [] });
        expect(model.items[0].type).toBe("point");
        expect(DateTime.fromJSDate(model.items[0].start).toFormat("yyyy-MM-dd HH:mm")).toBe("2026-11-20 00:00");
        expect(model.items[0].editable.updateTime).toBe(false);
    });

    for (const [side, plannedDate] of [
        ["start", "2026-11-27 08:00:00"],
        ["end", "2026-11-27 17:00:00"],
    ]) {
        test(`a milestone with its ${side} date alone is a point on that date`, () => {
            const task = makeTask({ id: 4, name: "Launch", task_type: "milestone", [`planned_date_${side}`]: plannedDate });
            withOneDate(task, side);
            const model = buildGanttModel(makePayload({ tasks: [task], unscheduled: [] }), {
                groupBy: "task",
                facets: [],
                columns: [],
            });
            expect(model.items[0].type).toBe("point");
            expect(dateToUtc(model.items[0].start)).toBe(plannedDate);
            expect(model.items[0].tooltip.at(-1)).toBe("Nov 27");
        });

        test(`the tooltip of a bar with its ${side} date alone shows that date and not the padded one`, () => {
            const task = makeTask({ id: 1, name: "Design" });
            withOneDate(task, side);
            const model = buildGanttModel(makePayload({ tasks: [task], unscheduled: [] }), {
                groupBy: "task",
                facets: [],
                columns: [],
            });
            expect(model.items[0].type).toBe("range");
            expect(model.items[0].tooltip.at(-1)).toBe(side === "start" ? "Start: Nov 16" : "End: Nov 18");
        });
    }

    test("a sub-task outside its parent's group names it in one translated sentence", () => {
        patchTranslations({ project_team_dashboard: { "sub-task of %(parent)s": "%(parent)s の子タスク" } });
        const model = buildGanttModel(makePayload({ unscheduled: [] }), { groupBy: "stage", facets: [], columns: [] });
        expect(model.groups.find((group) => group.id === "t_3").label.outsideParentText).toBe("PROJ-2 の子タスク");
    });

    test("an overlapping bar's tooltip ends with the tasks it overlaps, in one translated sentence", () => {
        patchTranslations({ project_team_dashboard: { "Overlaps: %(tasks)s": "Chevauche : %(tasks)s" } });
        const payload = makePayload({ unscheduled: [] });
        // Alice's overdue design runs into her build; Bob's build covers its own sub-task
        payload.tasks[0].planned_date_end = "2026-11-20 17:00:00";
        const model = buildGanttModel(payload, { groupBy: "user", facets: [], columns: [] });
        const overlapping = model.items.filter((item) => item.className.includes("gantt-overlap"));
        expect(Object.fromEntries(overlapping.map((item) => [item.id, item.tooltip.at(-1)]))).toEqual({
            ut_7_1: "Chevauche : PROJ-2",
            ut_7_2: "Chevauche : PROJ-1",
        });
        expect(model.items.find((item) => item.id === "ut_7_1").tooltip).toInclude("Overdue");
    });

    test("the baseline is a thin bar under each task that has one", () => {
        const tasks = makeTasks();
        tasks[0].baseline_date_start = "2026-11-15 08:00:00";
        tasks[0].baseline_date_end = "2026-11-17 17:00:00";
        const payload = makePayload({ tasks, unscheduled: [] });
        const hidden = buildGanttModel(payload, { groupBy: "task", facets: [], columns: [] });
        expect(hidden.items.filter((item) => item.className === "gantt-baseline")).toHaveLength(0);
        const shown = buildGanttModel(payload, { groupBy: "task", facets: [], columns: [], showBaseline: true });
        const baselines = shown.items.filter((item) => item.className === "gantt-baseline");
        expect(baselines.map((item) => [item.id, item.group])).toEqual([["bl_t_1", "t_1"]]);
        expect(baselines[0].start.getTime()).toBe(Date.UTC(2026, 10, 15, 8));
    });
});

describe.tags("desktop");
describe("GanttView", () => {
    before(() => visTimeline.load());

    beforeEach(() => {
        mockDate("2026-11-18 10:00:00", 1);
    });

    test("loads the project's tasks and lays out each person's rows", async () => {
        const loads = [];
        serveGanttData(loads);
        await mountGantt();
        expect(loads).toEqual([{ project_ids: [1], show_completed: false, include_stage_history: false }]);
        expect(labelTexts()).toEqual([
            "Alice",
            "↳ PROJ-1 Design",
            "↳ PROJ-2 Build",
            "Bob",
            "PROJ-2 Build",
            "↳ PROJ-3 Build API",
            "Unassigned",
            "↳ PROJ-4 Launch",
            "Unscheduled (1)",
        ]);
        expect(".o_gantt_timeline .vis-item[data-id='ut_7_1'] .gantt-progress-label").toHaveText("40%");
        expect(".o_gantt_timeline .vis-item[data-id='ut_0_4'] .gantt-milestone-diamond").toHaveCount(1);
        expect(".o_gantt_timeline .vis-item[data-id='ut_7_1']").toHaveClass("gantt-overdue");
        expect(".o_gantt_no_dates").toHaveText("1 task without dates");
        expect(queryAllTexts(".o_gantt_legend_stage")).toEqual(["In Progress", "Review"]);
        expect(".o_gantt_arrows_svg .o_gantt_dep_hit").toHaveCount(1);
        expect(".o_gantt_save_baseline").toHaveCount(1);
    });

    test("bars and tooltips keep the chart's look over the stylesheet vis-timeline adds after the bundle", async () => {
        serveGanttData([]);
        await mountGantt();
        const bar = queryOne(".o_gantt_timeline .vis-item[data-id='ut_8_3']");
        expect(bar).not.toHaveClass("gantt-overdue");
        expect(bar).not.toHaveClass("gantt-overlap");
        expect(getComputedStyle(bar).borderTopStyle).toBe("none");
        const overdue = queryOne(".o_gantt_timeline .vis-item[data-id='ut_7_1']");
        expect(getComputedStyle(overdue).borderTopWidth).toBe("2px");

        await hover(bar);
        const tooltip = queryOne(".o_gantt_view .vis-tooltip");
        expect(getComputedStyle(tooltip).fontFamily).toBe(getComputedStyle(queryOne(".o_gantt_view")).fontFamily);
        expect(getComputedStyle(tooltip).borderTopStyle).toBe("none");
    });

    test("an overdue bar that overlaps another keeps its solid outline, the other one is dashed", async () => {
        serveGanttData([], () => {
            const payload = makePayload();
            // Alice's overdue design runs into her build
            payload.tasks[0].planned_date_end = "2026-11-20 17:00:00";
            return payload;
        });
        await mountGantt();
        const overdue = queryOne(".o_gantt_timeline .vis-item[data-id='ut_7_1']");
        const build = queryOne(".o_gantt_timeline .vis-item[data-id='ut_7_2']");
        expect(overdue).toHaveClass(["gantt-overdue", "gantt-overlap"]);
        expect(build).toHaveClass("gantt-overlap");
        expect(build).not.toHaveClass("gantt-overdue");
        expect(getComputedStyle(overdue).borderStyle).toBe("solid");
        expect(getComputedStyle(build).borderStyle).toBe("dashed");
        expect(getComputedStyle(overdue).borderColor).toBe(getComputedStyle(build).borderColor);
    });

    test("grouped by user, an overlapping bar names the tasks it overlaps and the legend explains the outline", async () => {
        const loads = [];
        const plannedTask = (id, key, name, start, end, values = {}) =>
            makeTask({
                id,
                key,
                name,
                planned_date_start: `${start} 01:00:00`,
                planned_date_end: `${end} 00:00:00`,
                ...values,
            });
        serveGanttData(loads, () =>
            makePayload({
                tasks: [
                    plannedTask(1, "T-1", "Plan", "2026-11-02", "2026-11-10", { child_ids: [2] }),
                    plannedTask(2, "T-2", "Plan the parts", "2026-11-04", "2026-11-06", {
                        parent_id: 1,
                        parent_label: "T-1",
                    }),
                    plannedTask(3, "T-3", "Build", "2026-11-05", "2026-11-12", { is_overdue: true }),
                    plannedTask(4, "T-4", "Test", "2026-11-12", "2026-11-14"),
                    plannedTask(5, "", "Review <b>copy</b>", "2026-11-13", "2026-11-15"),
                ],
                unscheduled: [],
            })
        );
        const gantt = await mountGantt();
        const overlapLines = Object.fromEntries(
            gantt.itemsDataSet
                .get()
                .filter((item) => item.className.includes("gantt-overlap"))
                .map((item) => [item.id, item.tooltip.at(-1)])
        );
        // neither a sub-task inside its parent nor a task starting after another ends is an overlap
        expect(overlapLines).toEqual({
            ut_7_1: "Overlaps: T-3",
            ut_7_2: "Overlaps: T-3",
            ut_7_3: "Overlaps: T-1, T-2",
            ut_7_4: "Overlaps: Review <b>copy</b>",
            ut_7_5: "Overlaps: T-4",
        });
        expect(gantt.itemsDataSet.get("ut_7_3").tooltip).toInclude("Overdue");

        await hover(".o_gantt_timeline .vis-item[data-id='ut_7_4']");
        expect(queryAllTexts(".o_gantt_view .vis-tooltip .o_gantt_tooltip > div").at(-1)).toBe(
            "Overlaps: Review <b>copy</b>"
        );
        expect(".o_gantt_view .vis-tooltip b").toHaveCount(0);

        const legendEntry = queryOne(".o_gantt_legend .o_gantt_legend_overlap_item");
        expect(legendEntry).toHaveText("Overlap");
        expect(legendEntry.title).toMatch(/overlap another task of the same person/);
        expect(legendEntry.title).toMatch(/An overdue task keeps its solid outline/);
        expect(getComputedStyle(queryOne(".o_gantt_legend_overlap", { root: legendEntry })).borderTopStyle).toBe(
            "dashed"
        );

        // grouped by task or stage no bar is outlined, nor is the legend's entry shown
        for (const grouping of ["task", "stage"]) {
            await contains(`.o_gantt_groupings [data-group='${grouping}']`).click();
            await animationFrame();
            await animationFrame();
            expect(".o_gantt_timeline .vis-item.gantt-overlap").toHaveCount(0);
            expect(".o_gantt_legend_overlap_item").toHaveCount(0);
        }
        await contains(".o_gantt_groupings [data-group='user']").click();
        await animationFrame();
        await animationFrame();
        expect(".o_gantt_timeline .vis-item.gantt-overlap").toHaveCount(5);
        expect(".o_gantt_legend_overlap_item").toHaveCount(1);

        // nor with the stage history
        await contains(".o_gantt_stage_history").click();
        await animationFrame();
        await animationFrame();
        expect(loads.at(-1).include_stage_history).toBe(true);
        expect(".o_gantt_timeline .vis-item.gantt-overlap").toHaveCount(0);
        expect(".o_gantt_legend_overlap_item").toHaveCount(0);
    });

    test("a bar with its progress label is as high as a bar without", async () => {
        serveGanttData([], () => {
            const payload = makePayload();
            Object.assign(payload.tasks[2], { planned_hours: 8, progress: 50 });
            return payload;
        });
        await mountGantt();
        const labelBar = queryOne(".o_gantt_timeline .vis-item[data-id='ut_8_3']");
        const plainBar = queryOne(".o_gantt_timeline .vis-item[data-id='ut_8_2']");
        expect(queryAll(".gantt-progress-label", { root: labelBar })).toHaveLength(1);
        expect(queryAll(".gantt-progress-label", { root: plainBar })).toHaveLength(0);
        expect(labelBar.getBoundingClientRect().height).toBe(plainBar.getBoundingClientRect().height);
    });

    test("every CSS variable the stylesheet names is one the web client defines", async () => {
        const names = new Set();
        for (const rule of await styleRulesOf([GANTT_STYLESHEET])) {
            for (const [, name] of rule.style.cssText.matchAll(/var\((--[\w-]+)/g)) {
                names.add(name);
            }
        }
        const rootStyle = getComputedStyle(document.documentElement);
        expect(names.size).toBeGreaterThan(5);
        expect([...names].filter((name) => !rootStyle.getPropertyValue(name))).toEqual([]);
    });

    test("the rules of vis-timeline are in the page once, injected by its script", () => {
        const majorGridRules = [...document.styleSheets].flatMap((sheet) =>
            [...sheet.cssRules].filter((rule) => rule.selectorText === ".vis-time-axis .vis-grid.vis-major")
        );
        expect(majorGridRules).toHaveLength(1);
        expect(majorGridRules[0].parentStyleSheet.ownerNode.tagName).toBe("STYLE");
    });

    test("the axis' weeks start on the first day of the week of the user's language, numbered as the web client numbers them", async () => {
        const { moment } = await visTimeline.load();
        const globalLocale = moment.locale();
        for (const [weekStart, firstWeekday] of [
            [1, 1],
            [3, 3],
            [6, 6],
            [7, 0],
        ]) {
            // getLocalYearAndWeek reads the week start of the user's language
            patchWithCleanup(localization, { weekStart });
            const axisMoment = weekStartMoment(moment, weekStart);
            expect(axisMoment(localDate(2026, 10, 19)).startOf("week").day()).toBe(firstWeekday);
            // the days around a new year, where the week of a date and its year's can part; each side
            // reads the calendar day on its own clock: moment the browser's zone, luxon the mocked one
            for (let offset = 0; offset < 32; offset++) {
                const day = DateTime.local(2026, 12, 20).plus({ days: offset });
                expect(axisMoment([day.year, day.month - 1, day.day]).week()).toBe(getLocalYearAndWeek(day).week);
            }
        }
        expect(moment.locale()).toBe(globalLocale);
    });

    test("the axis names the months and weekdays in the user's language, on the week start of theirs", async () => {
        const { moment } = await visTimeline.load();
        const formats = ["MMMM YYYY", "D MMMM", "MMM", "ddd D"];
        for (const [locale, labels] of [
            ["fr-FR", ["novembre 2026", "19 novembre", "nov.", "jeu. 19"]],
            ["ar-001", ["نوفمبر 2026", "19 نوفمبر", "نوفمبر", "الخميس 19"]],
            ["en-US", ["November 2026", "19 November", "Nov", "Thu 19"]],
        ]) {
            const axisMoment = weekStartMoment(moment, 1, locale);
            expect(formats.map((format) => axisMoment(localDate(2026, 10, 19)).format(format))).toEqual(labels);
            expect(axisMoment(localDate(2026, 10, 19)).startOf("week").day()).toBe(1);
        }
    });

    test("the axis of the chart names the months in the user's language", async () => {
        serverState.lang = "fr_FR";
        serveGanttData([]);
        await mountGantt();
        const monthLabels = queryAllTexts(".o_gantt_timeline .vis-time-axis .vis-text.vis-major:not(.vis-measure)");
        expect(monthLabels).toInclude("novembre 2026");
        expect(monthLabels.filter((label) => label.includes("November"))).toEqual([]);
    });

    test("the stylesheets of the chart and the dashboard name no fixed colour, only the web client's", async () => {
        const fixedColour = /#[\da-f]{3,8}\b|rgba?\(\s*[\d.]|(?<![-\w])(white|black)(?![-\w])/i;
        const styleRules = await styleRulesOf([GANTT_STYLESHEET, DASHBOARD_STYLESHEET]);
        expect(styleRules.length).toBeGreaterThan(50);
        expect(styleRules.filter((rule) => fixedColour.test(rule.style.cssText)).map((rule) => rule.selectorText)).toEqual(
            []
        );
    });

    test("the panel, grid and row lines of vis-timeline take the web client's border colour", async () => {
        serveGanttData([]);
        await mountGantt();
        const probe = document.createElement("div");
        probe.style.borderTopColor = "var(--border-color)";
        queryOne(".o_gantt_view").append(probe);
        const borderColor = getComputedStyle(probe).borderTopColor;
        probe.remove();
        const lines = [
            [".vis-panel.vis-center", "borderTopColor"],
            [".vis-time-axis .vis-grid.vis-minor", "borderLeftColor"],
            [".vis-time-axis .vis-grid.vis-major", "borderLeftColor"],
            [".vis-foreground .vis-group", "borderBottomColor"],
            [".vis-labelset .vis-label", "borderBottomColor"],
        ];
        expect(borderColor).toMatch(/^rgb/);
        expect(
            Object.fromEntries(
                lines.map(([selector, side]) => [selector, getComputedStyle(queryFirst(`.o_gantt_timeline ${selector}`))[side]])
            )
        ).toEqual(Object.fromEntries(lines.map(([selector]) => [selector, borderColor])));
    });

    test("every control of the chart is named, and no icon adds its own name to it", async () => {
        serveGanttData([]);
        await mountGantt();
        // an icon's ligature reads as text unless it is hidden or inside a control named otherwise
        const speakingIcons = queryAll(".o_gantt_view .oi:not([aria-hidden='true'])").filter(
            (icon) => !icon.closest("[aria-label]")
        );
        expect(speakingIcons).toEqual([]);
        const unnamedControls = queryAll(".o_gantt_view button, .o_gantt_view [role='button']").filter(
            (control) => !control.ariaLabel && !control.title && !control.textContent.trim()
        );
        expect(unnamedControls).toEqual([]);
    });

    for (const direction of ["ltr", "rtl"]) {
        const isRtl = direction === "rtl";

        test(`the link handle sticks out of a bar's end, as high as the bar, and the columns follow the text, ${direction}`, async () => {
            defineParams({ lang_parameters: { direction } });
            serveGanttData([]);
            const gantt = await mountGantt();
            gantt.timeline.setSelection(["ut_8_3"]);
            await animationFrame();
            const bar = queryOne(".o_gantt_timeline .vis-item[data-id='ut_8_3']");
            expect(queryAll(".gantt-progress-label", { root: bar })).toHaveLength(0);
            const barRect = bar.getBoundingClientRect();
            const handleRect = queryOne(".o_gantt_dep_handle", { root: bar }).getBoundingClientRect();
            expect(isRtl ? barRect.left - handleRect.right : handleRect.left - barRect.right).toBeCloseTo(0, {
                margin: 1,
            });
            expect(handleRect.height).toBeCloseTo(barRect.height, { margin: 1 });
            expect(barRect.height).toBeCloseTo(24, { margin: 1 });
            const cellStyle = getComputedStyle(queryFirst(".o_gantt_timeline .o_gantt_cell"));
            expect([cellStyle.borderLeftWidth, cellStyle.borderRightWidth]).toEqual(isRtl ? ["0px", "1px"] : ["1px", "0px"]);
            expect(bar.style.background).toInclude(isRtl ? "to left" : "to right");
        });

        test(`a press where the link handle of a selected bar is drawn links it, and the bar keeps its move and resize areas, ${direction}`, async () => {
            defineParams({ lang_parameters: { direction } });
            const calls = [];
            serveGanttData([]);
            onRpc("project.task", "gantt_add_dependency", ({ args }) => {
                calls.push(args);
                return true;
            });
            const gantt = await mountGantt();
            await showChart(gantt);
            gantt.timeline.setSelection(["ut_7_1"]);
            await animationFrame();
            const bar = queryOne(".o_gantt_timeline .vis-item[data-id='ut_7_1']");
            const handle = queryOne(".o_gantt_dep_handle", { root: bar });
            const handleCentre = centreOf(handle);
            expect(elementAt(handleCentre)).toBe(handle);
            const barRect = bar.getBoundingClientRect();
            expect(elementAt({ x: barRect.left + barRect.width / 2, y: handleCentre.y })).toBe(
                queryOne(".vis-drag-center", { root: bar })
            );
            const endInside = { x: isRtl ? barRect.left + 2 : barRect.right - 2, y: handleCentre.y };
            expect(elementAt(endInside)).toBe(queryOne(isRtl ? ".vis-drag-left" : ".vis-drag-right", { root: bar }));

            await pointerDown(elementAt(handleCentre), { position: handleCentre });
            await animationFrame();
            expect(".o_gantt_link_overlay line").toHaveCount(1);
            const targetCentre = centreOf(queryOne(".o_gantt_timeline .vis-item[data-id='ut_8_3']"));
            await pointerUp(elementAt(targetCentre), { position: targetCentre });
            await animationFrame();
            expect(calls).toEqual([[[3], 1]]);
        });

        test(`an arrow runs from the predecessor's end to the successor's start, ${direction}`, async () => {
            defineParams({ lang_parameters: { direction } });
            serveGanttData([]);
            const gantt = await mountGantt();
            const [edge] = gantt.model.edges;
            const contentLeft = queryOne(".o_gantt_timeline .vis-center .vis-content").getBoundingClientRect().left;
            const fromRect = queryOne(`.o_gantt_timeline .vis-item[data-id='${edge.from}']`).getBoundingClientRect();
            const toRect = queryOne(`.o_gantt_timeline .vis-item[data-id='${edge.to}']`).getBoundingClientRect();
            const path = queryOne(".o_gantt_arrows_svg .o_gantt_dep_hit").getAttribute("d");
            const [, startX, exitX] = path.match(/^M([-\d.]+),[-\d.]+ H([-\d.]+)/).map(Number);
            const endX = Number(path.match(/H([-\d.]+)$/)[1]);
            expect(startX).toBeCloseTo((isRtl ? fromRect.left : fromRect.right) - contentLeft, { margin: 1 });
            expect(endX).toBeCloseTo((isRtl ? toRect.right : toRect.left) - contentLeft, { margin: 1 });
            expect(Math.sign(exitX - startX)).toBe(isRtl ? -1 : 1);
        });

        test(`time off is shaded in its rows at its hours, follows a drag of the chart and goes with its days, ${direction}`, async () => {
            defineParams({ lang_parameters: { direction } });
            const [start, end] = ["2026-11-20 00:00:00", "2026-11-21 00:00:00"];
            serveGanttData([], () => makePayload({ time_off: { user_8: [[start, end]] } }));
            const gantt = await mountGantt();
            await showChart(gantt);
            const expectShadesInPlace = () => {
                const chartRect = queryOne(".o_gantt_timeline .vis-center .vis-content").getBoundingClientRect();
                const window = gantt.timeline.getWindow();
                const xOf = (value) => {
                    const offset = ((utcToDate(value) - window.start) / (window.end - window.start)) * chartRect.width;
                    return isRtl ? chartRect.right - offset : chartRect.left + offset;
                };
                const [left, right] = isRtl ? [xOf(end), xOf(start)] : [xOf(start), xOf(end)];
                const shades = queryAll(".o_gantt_timeline .gantt-time-off");
                expect(shades).toHaveLength(2);
                // Bob, 8, has two rows
                ["ut_8_2", "ut_8_3"].forEach((rowId, index) => {
                    const bar = queryOne(`.o_gantt_timeline .vis-item[data-id='${rowId}']`);
                    const rowRect = bar.closest(".vis-group").getBoundingClientRect();
                    const shadeRect = shades[index].getBoundingClientRect();
                    expect(shadeRect.left).toBeCloseTo(left, { margin: 1 });
                    expect(shadeRect.right).toBeCloseTo(right, { margin: 1 });
                    expect(shadeRect.top).toBeCloseTo(rowRect.top, { margin: 1 });
                    expect(shadeRect.height).toBeCloseTo(rowRect.height, { margin: 1 });
                });
                return left;
            };
            const leftBefore = expectShadesInPlace();

            // a press on the shade, above the bar: vis-timeline loses a drag whose first element goes
            const pressed = queryFirst(".o_gantt_timeline .gantt-time-off").getBoundingClientRect();
            const from = { x: pressed.left + pressed.width / 2, y: pressed.top + 2 };
            const row = queryOne(".o_gantt_timeline .vis-item[data-id='ut_8_2']").closest(".vis-group");
            const { moveTo, drop } = await drag(elementAt(from), { position: from });
            // the first move only starts vis-timeline's drag
            for (const distance of [10, 30, 60]) {
                await moveTo(row, { position: { x: from.x + distance, y: from.y } });
                await animationFrame();
            }
            expect(expectShadesInPlace() - leftBefore).toBeGreaterThan(40);
            await drop();
            await animationFrame();
            expectShadesInPlace();
            expect(gantt.settings.window.start).toBe(gantt.timeline.getWindow().start.getTime());

            const showWindow = async (windowStart, windowEnd) => {
                gantt.timeline.setWindow(windowStart, windowEnd, { animation: false });
                await animationFrame();
            };
            await showWindow(localDate(2026, 10, 18), localDate(2026, 10, 24));
            expectShadesInPlace();
            await showWindow(localDate(2026, 10, 22), localDate(2026, 10, 29));
            expect(".o_gantt_timeline .gantt-time-off").toHaveCount(0);
            await showWindow(localDate(2026, 10, 12), localDate(2026, 10, 19));
            expect(".o_gantt_timeline .gantt-time-off").toHaveCount(0);
            // an hour in the middle: the shade fills the row, cut to a width a browser can draw
            await showWindow(localDate(2026, 10, 20, 12), localDate(2026, 10, 20, 13));
            const chartRect = queryOne(".o_gantt_timeline .vis-center .vis-content").getBoundingClientRect();
            const shadeRect = queryFirst(".o_gantt_timeline .gantt-time-off").getBoundingClientRect();
            expect(shadeRect.left).toBeLessThan(chartRect.left + 1);
            expect(shadeRect.right).toBeGreaterThan(chartRect.right - 1);
            expect(shadeRect.width).toBeLessThan(chartRect.width * 4);
        });

        test(`the names are capped between the chart's outer edge and the timeline, the columns header over their cells, before and after a resize, ${direction}`, async () => {
            defineParams({ lang_parameters: { direction } });
            serveGanttData([], () => {
                const payload = makePayload();
                payload.tasks[0].name = "Design every screen of the onboarding flow for each market the mobile app sells in";
                return payload;
            });
            await mountGantt();
            const expectNamesLayout = () => {
                const chartWidth = queryOne(".o_gantt_timeline").offsetWidth;
                const columnsWidth = shownColumnsWidth(activeColumns(["end"], "user"), chartWidth);
                const names = queryOne(`.o_gantt_timeline .vis-panel.${isRtl ? "vis-right" : "vis-left"}`);
                expect(names.offsetWidth).toBeCloseTo(sidebarMaxWidth(chartWidth, columnsWidth), { margin: 1 });
                const namesRect = names.getBoundingClientRect();
                // vis-timeline places its panels by its root's outer width, its 1px border included
                const rootRect = queryOne(".o_gantt_timeline .vis-timeline").getBoundingClientRect();
                expect(isRtl ? rootRect.right - namesRect.right : namesRect.left - rootRect.left).toBeCloseTo(0, {
                    margin: 2,
                });
                const centerRect = queryOne(".o_gantt_timeline .vis-panel.vis-center").getBoundingClientRect();
                expect(isRtl ? namesRect.left - centerRect.right : centerRect.left - namesRect.right).toBeCloseTo(0, {
                    margin: 1,
                });
                const bodyCell = queryFirst(".o_gantt_cell[data-column='end']", { root: names });
                const bodyRect = bodyCell.getBoundingClientRect();
                const headerCell = queryOne(".o_gantt_timeline .o_gantt_cols_header .o_gantt_cell:last-child");
                const headerRect = headerCell.getBoundingClientRect();
                expect(headerRect.left).toBeCloseTo(bodyRect.left, { margin: 1 });
                expect(headerRect.right).toBeCloseTo(bodyRect.right, { margin: 1 });
                expect(bodyRect.left >= namesRect.left && bodyRect.right <= namesRect.right).toBe(true);
            };
            expectNamesLayout();
            await resize({ width: 1024 });
            await animationFrame();
            expectNamesLayout();
        });

        test(`a name too long for the names' panel is cut and leaves the key whole, ${direction}`, async () => {
            defineParams({ lang_parameters: { direction } });
            serveGanttData([], () => {
                const payload = makePayload();
                payload.tasks[0].name = "Design every screen of the onboarding flow for each market the mobile app sells in";
                payload.tasks[0].parent_label = "PROJ-9";
                return payload;
            });
            await mountGantt();
            const label = queryAll(".o_gantt_timeline .vis-labelset .o_gantt_label_name").find((name) =>
                name.textContent.includes("onboarding")
            );
            expect(getComputedStyle(label).direction).toBe(direction);
            expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
            const labelRect = label.getBoundingClientRect();
            const keyRect = queryOne(".gantt-task-key", { root: label }).getBoundingClientRect();
            expect(keyRect.left).toBeGreaterThan(labelRect.left - 1);
            expect(keyRect.right).toBeLessThan(labelRect.right + 1);
            const iconRect = queryOne(".o_gantt_open_task", { root: label }).getBoundingClientRect();
            expect(isRtl ? iconRect.left >= keyRect.right : iconRect.right <= keyRect.left).toBe(true);
        });

        test(`a new cap of the names lays the panels out again without rendering the bars again, ${direction}`, async () => {
            defineParams({ lang_parameters: { direction } });
            serveGanttData([], () => {
                const payload = makePayload();
                payload.tasks[0].name = "Design every screen of the onboarding flow for each market the mobile app sells in";
                return payload;
            });
            const gantt = await mountGantt();
            const { itemSet } = gantt.timeline;
            const markDirty = itemSet.markDirty.bind(itemSet);
            const refreshes = [];
            patchWithCleanup(itemSet, {
                markDirty: (options) => {
                    if (options?.refreshItems) {
                        refreshes.push(options);
                    }
                    return markDirty(options);
                },
            });
            const capWidth = gantt.sidebar.laidOutWidth;
            await resize({ width: 1024 });
            await animationFrame();
            expect(gantt.sidebar.laidOutWidth).not.toBe(capWidth);
            // laid out again, the panel at the chart's far edge (the names right to left, the bars left
            // to right) ends on it; vis places its panels by its root's outer width, both 1px borders included
            const rootRect = queryOne(".o_gantt_timeline .vis-timeline").getBoundingClientRect();
            const farRect = queryOne(
                `.o_gantt_timeline .vis-panel.${isRtl ? "vis-right" : "vis-center"}`
            ).getBoundingClientRect();
            expect(rootRect.right - farRect.right).toBeCloseTo(0, { margin: 3 });
            expect(refreshes).toEqual([]);
        });
    }

    for (const [weekStart, firstWeekday] of [
        [1, 1],
        [7, 0],
    ]) {
        test(`the week scale starts each week on weekday ${firstWeekday} when the language's week starts there`, async () => {
            defineParams({ lang_parameters: { week_start: weekStart } });
            serveGanttData([]);
            const gantt = await mountGantt();
            const { toTime } = gantt.timeline.body.util;
            const weekdays = queryAll(".o_gantt_timeline .vis-time-axis .vis-text.vis-minor:not(.vis-measure)")
                .map((label) => toTime(parseFloat(label.style.transform.match(/translate\((-?[\d.]+)px/)[1])))
                // a label also marks the first day of each month, and its position is rounded to the pixel
                .map((labelTime) => new Date(labelTime.getTime() + 3600000))
                .filter((labelDate) => labelDate.getDate() !== 1)
                .map((labelDate) => labelDate.getDay());
            expect(weekdays.length).toBeGreaterThan(2);
            expect([...new Set(weekdays)]).toEqual([firstWeekday]);
        });
    }

    test("without a project nothing is loaded", async () => {
        const loads = [];
        serveGanttData(loads);
        await mountGantt({ projectId: false, projects: PROJECTS });
        expect(loads).toEqual([]);
        expect(".o_gantt_empty_state").toHaveText("Add a project to see its tasks on the Gantt chart.");
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(0);
    });

    test("time off is drawn behind the bars and explained in the legend, only when there is some", async () => {
        let timeOff = [["2026-11-20 00:00:00", "2026-11-21 00:00:00"]];
        serveGanttData([], () => makePayload({ time_off: { user_7: timeOff } }));
        const gantt = await mountGantt();
        expect(".o_gantt_timeline .vis-background .vis-item.gantt-time-off").toHaveCount(2);
        expect(".o_gantt_legend_time_off_item").toHaveText("Time off");
        const shade = queryFirst(".o_gantt_timeline .vis-item.gantt-time-off");
        expect(getComputedStyle(shade).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
        expect(gantt.excelExportRows().filter((row) => row.kind === "task").map((row) => row.start_day)[0]).toBe("2026-11-16");
        timeOff = [];
        await gantt.loadData();
        await animationFrame();
        expect(".o_gantt_timeline .vis-item.gantt-time-off").toHaveCount(0);
        expect(".o_gantt_legend_time_off_item").toHaveCount(0);
    });

    test("only the rows on screen are shaded, once each after a scroll away and back or a group closed and opened", async () => {
        const leave = ["2026-11-20 00:00:00", "2026-11-21 00:00:00"];
        const tasks = [...Array(60).keys()].map((index) => makeTask({ id: index + 1, name: `Task ${index + 1}` }));
        // Bob, 8, has no time off: Alice's is not the whole chart's
        tasks.push(makeTask({ id: 61, user_list: [{ id: 8, name: "Bob" }] }));
        serveGanttData([], () => makePayload({ tasks, unscheduled: [], time_off: { user_7: [leave], user_8: [] } }));
        const gantt = await mountGantt();
        await showChart(gantt);
        // the browser may send this event once the chart is gone, which vis-timeline fails on
        gantt.labelPanel().addEventListener("scroll", (ev) => ev.stopImmediatePropagation(), { capture: true });
        const { itemSet } = gantt.timeline;
        const rowsWith = (layer, selector) =>
            Object.keys(itemSet.groups).flatMap((rowId) =>
                queryAll(selector, { root: itemSet.groups[rowId].dom[layer] }).map(() => rowId)
            );
        /** The rows of Alice, 7, that vis-timeline draws, each shaded once and no other row with them. */
        const shadedRows = () => {
            const rowIds = rowsWith("background", ".gantt-time-off");
            expect(rowIds).toEqual(rowsWith("foreground", ".vis-item[data-id^='ut_7_']"));
            return rowIds;
        };
        const scrollBy = async (deltaY) => {
            await manuallyDispatchProgrammaticEvent(queryOne(".o_gantt_timeline .vis-center"), "wheel", { deltaY });
            await animationFrame();
        };
        await scrollBy(5000);
        const lastRows = shadedRows();
        expect(lastRows).toInclude("ut_7_60");
        await scrollBy(-5000);
        const firstRows = shadedRows();
        expect(firstRows.length).toBeGreaterThan(5);
        expect(firstRows.filter((rowId) => lastRows.includes(rowId))).toEqual([]);
        await scrollBy(5000);
        expect(shadedRows()).toEqual(lastRows);

        itemSet.toggleGroupShowNested(itemSet.groups.user_7);
        await animationFrame();
        expect(".o_gantt_timeline .gantt-time-off").toHaveCount(0);
        itemSet.toggleGroupShowNested(itemSet.groups.user_7);
        await animationFrame();
        expect(shadedRows().length).toBeGreaterThan(5);
    });

    test("drawing the shades makes vis-timeline draw nothing again", async () => {
        serveGanttData([], () => makePayload({ time_off: { user_7: [["2026-11-20 00:00:00", "2026-11-21 00:00:00"]] } }));
        const gantt = await mountGantt();
        await showChart(gantt);
        // vis-timeline looks at its size every second and may draw for that
        gantt.timeline.setOptions({ autoResize: false });
        await animationFrame();
        gantt.timeline.on("changed", () => expect.step("changed"));
        gantt.timeline.redraw();
        for (let frame = 0; frame < 5; frame++) {
            await animationFrame();
        }
        expect(".o_gantt_timeline .gantt-time-off").toHaveCount(2);
        expect.verifySteps(["changed"]);
    });

    test("a load the server refuses shows its message", async () => {
        onRpc("project.project", "get_gantt_chart_data", () => {
            throw makeServerError({ message: "No access to this project." });
        });
        await mountGantt();
        expect(".o_gantt_error p:first").toHaveText("The Gantt chart could not be loaded.");
        expect(".o_gantt_error p:last").toHaveText("No access to this project.");
    });

    test("projects are added and removed from the picker", async () => {
        const loads = [];
        serveGanttData(loads, () => makePayload());
        await mountGantt();
        await contains(".o_gantt_project_add .o_select_menu_toggler").click();
        await contains(".o_select_menu_item:contains(Mobile App)").click();
        await animationFrame();
        expect(loads.at(-1).project_ids).toEqual([1, 2]);
        expect(queryAllTexts(".o_gantt_project_picker .o_tag")).toEqual(["PROJ - Website", "Mobile App"]);
        await click(".o_gantt_project_picker .o_tag:first .o_delete");
        await animationFrame();
        expect(loads.at(-1).project_ids).toEqual([2]);
        await click(".o_gantt_project_picker .o_tag .o_delete");
        await animationFrame();
        expect(loads).toHaveLength(3);
        expect(".o_gantt_empty_state").toHaveCount(1);
    });

    test("show closed reloads with the closed tasks", async () => {
        const loads = [];
        serveGanttData(loads, (kwargs) => {
            const payload = makePayload();
            if (kwargs.show_completed) {
                payload.tasks.push(CLOSED_TASK);
            }
            return payload;
        });
        await mountGantt();
        expect(labelTexts()).not.toInclude("↳ PROJ-5 Kick-off");
        await contains(".o_gantt_show_completed").click();
        await animationFrame();
        await animationFrame();
        expect(loads.at(-1)).toEqual({ project_ids: [1], show_completed: true, include_stage_history: false });
        expect(".o_gantt_show_completed").toHaveClass("active");
        expect(labelTexts()).toInclude("↳ PROJ-5 Kick-off");
        expect(queryAllTexts(".o_gantt_legend_stage")).toEqual(["In Progress", "Review", "Done"]);
    });

    test("grouping by task or stage rebuilds the rows without a reload", async () => {
        const loads = [];
        serveGanttData(loads);
        await mountGantt();
        await contains(".o_gantt_groupings [data-group='stage']").click();
        await animationFrame();
        expect(labelTexts().slice(0, 1)).toEqual(["In Progress (3)"]);
        expect(labelTexts()).toInclude("Review (1)");
        await contains(".o_gantt_groupings [data-group='task']").click();
        await animationFrame();
        expect(labelTexts().slice(0, 4)).toEqual([
            "PROJ-1 Design",
            "PROJ-2 Build",
            "↳ PROJ-3 Build API",
            "PROJ-4 Launch",
        ]);
        expect(loads).toHaveLength(1);
    });

    test("a column toggled is saved on the user and shown beside the names", async () => {
        const writes = [];
        serveGanttData([]);
        onRpc("res.users", "write", ({ args }) => {
            writes.push(args);
            return true;
        });
        await mountGantt();
        expect(queryAll(".o_gantt_timeline .o_gantt_cell[data-column='planned_hours']")).toHaveLength(0);
        await contains(".o_gantt_columns_toggle").click();
        expect(queryAllTexts(".o_gantt_column_option")).toEqual([
            "Assignees",
            "Start",
            "End",
            "Estimate",
            "Spent hours",
            "Progress",
            "Stage",
            "Size",
            "Task Type",
            "Tags",
        ]);
        // grouped by person, the assignees column would repeat the group
        expect(".o_gantt_column_option:contains(Assignees) input").toHaveAttribute("disabled");
        await contains(".o_gantt_column_option:contains(Estimate)").click();
        await animationFrame();
        expect(writes).toEqual([[[serverState.userId], { gantt_columns: "end,planned_hours" }]]);
        expect(".o_gantt_column_option:contains(Estimate) input").toBeChecked();
        expect(".o_gantt_timeline .vis-label .o_gantt_cell[data-column='planned_hours']").toHaveCount(5);
        await contains(".o_gantt_column_option:contains(Assignees)").click();
        expect(writes).toHaveLength(1);
    });

    test("search facets narrow the chart and go-to-task selects the bar", async () => {
        serveGanttData([]);
        await mountGantt();
        await click(".o_gantt_search_input");
        await animationFrame();
        expect(queryAllTexts(".o_gantt_search_field")).toEqual(["Assignee", "Task", "Key", "Stage", "Type"]);
        await click(".o_gantt_search_field[data-field='user_names']");
        await animationFrame();
        expect(queryAllTexts(".o_gantt_search_value")).toEqual(["Alice", "Bob"]);
        await click(".o_gantt_search_value:contains(Bob)");
        await animationFrame();
        expect(".o_gantt_search .o_tag").toHaveText("Assignee: Bob");
        // the shared build is drawn under the assignee searched for alone
        expect(labelTexts()).toEqual(["Bob", "PROJ-2 Build", "↳ PROJ-3 Build API"]);
        await click(".o_gantt_search_input");
        await press("Backspace");
        await animationFrame();
        expect(".o_gantt_search .o_tag").toHaveCount(0);
        expect(labelTexts()).toHaveLength(9);

        await click(".o_gantt_search_input");
        await edit("proj-3");
        await animationFrame();
        expect(queryAllTexts(".o_gantt_search_task")).toEqual(["PROJ-3 Build API"]);
        await click(".o_gantt_search_task");
        await animationFrame();
        expect(".o_gantt_timeline .vis-item.vis-selected").toHaveAttribute("data-id", "ut_8_3");
        expect(".o_gantt_timeline .vis-label.o_gantt_found").toHaveCount(1);
        await advanceTime(2500);
        await animationFrame();
        expect(".o_gantt_timeline .vis-label.o_gantt_found").toHaveCount(0);
    });

    test("dragging a bar's handle onto another bar adds the dependency", async () => {
        const calls = [];
        serveGanttData([]);
        onRpc("project.task", "gantt_add_dependency", ({ args }) => {
            calls.push(args);
            return true;
        });
        await mountGantt();
        await pointerDown(".o_gantt_timeline .vis-item[data-id='ut_7_1'] .o_gantt_dep_handle");
        await animationFrame();
        expect(".o_gantt_link_overlay line").toHaveCount(1);
        await pointerUp(".o_gantt_timeline .vis-item[data-id='ut_8_3']");
        await animationFrame();
        expect(calls).toEqual([[[3], 1]]);
        expect(".o_gantt_link_overlay").toHaveCount(0);
    });

    test("a dependency's lag is saved and the dependency removed from its arrow", async () => {
        const calls = [];
        const loads = [];
        serveGanttData(loads);
        onRpc("project.task", ["gantt_set_dependency_lag", "gantt_remove_dependency"], ({ method, args }) => {
            calls.push([method, args]);
            return true;
        });
        await mountGantt();
        await click(".o_gantt_arrows_svg .o_gantt_dep_hit");
        await animationFrame();
        expect(".o_gantt_dep_popover .fw-bold").toHaveText("PROJ-1 Design → PROJ-2 Build");
        expect(".o_gantt_dep_lag_input").toHaveValue(0);
        // Hoot types key by key and a number input drops a lone minus: set the value as a paste would
        const lagInput = queryOne(".o_gantt_dep_lag_input");
        lagInput.value = "-1";
        await manuallyDispatchProgrammaticEvent(lagInput, "input");
        await contains(".o_gantt_dep_save").click();
        expect(".o_notification_content").toHaveText(
            "Dependencies. The lag must be a whole number of days, zero or more."
        );
        expect(calls).toEqual([]);
        await contains(".o_gantt_dep_lag_input").edit("2", { confirm: false });
        await contains(".o_gantt_dep_save").click();
        await animationFrame();
        expect(calls).toEqual([["gantt_set_dependency_lag", [[2], 1, 2]]]);
        expect(".o_gantt_dep_popover").toHaveCount(0);
        expect(loads).toHaveLength(2);

        await click(".o_gantt_arrows_svg .o_gantt_dep_hit");
        await animationFrame();
        await contains(".o_gantt_dep_remove").click();
        await animationFrame();
        expect(calls.at(-1)).toEqual(["gantt_remove_dependency", [[2], 1]]);
        expect(loads).toHaveLength(3);
    });

    test("a manager saves the baseline after confirming and sees it", async () => {
        let saved = false;
        const calls = [];
        serveGanttData([], () => {
            const payload = makePayload();
            if (saved) {
                for (const task of payload.tasks) {
                    task.baseline_date_start = task.planned_date_start;
                    task.baseline_date_end = task.planned_date_end;
                }
            }
            return payload;
        });
        onRpc("project.project", "save_gantt_baselines", ({ args }) => {
            calls.push(args);
            saved = true;
            return true;
        });
        await mountGantt();
        await contains(".o_gantt_save_baseline").click();
        expect(".modal-body").toHaveText("Save the current plan as the project baseline? It replaces the current baseline.");
        await contains(".modal-footer .btn-primary").click();
        await animationFrame();
        await animationFrame();
        expect(calls).toEqual([[[1]]]);
        expect(".o_notification_content").toHaveText("Baseline saved.");
        expect(".o_gantt_show_baseline").toHaveClass("active");
        expect(".o_gantt_timeline .vis-item.gantt-baseline").not.toHaveCount(0);
    });

    test("showing a baseline that was never saved warns", async () => {
        serveGanttData([], () => makePayload({ is_project_manager: false }));
        await mountGantt();
        expect(".o_gantt_save_baseline").toHaveCount(0);
        await contains(".o_gantt_show_baseline").click();
        expect(".o_notification_content").toHaveText(
            "Baseline. None of the tasks shown has a baseline yet. A project manager can press Save Baseline to store the current plan."
        );
    });

    test("the Excel export downloads the file the server builds", async () => {
        const downloads = [];
        serveGanttData([]);
        onRpc("project.project", "export_gantt_excel", ({ args: [projectIds, rows] }) => {
            expect(projectIds).toEqual([1]);
            expect(rows.filter((row) => row.kind === "task").map((row) => row.task_id)).toEqual([1, 2, 2, 3, 4]);
            return { data: btoa("xlsx bytes"), filename: "Website - Gantt.xlsx" };
        });
        patchWithCleanup(downloadFile, {
            _download: (data, filename, mimetype) => downloads.push({ data, filename, mimetype }),
        });
        await mountGantt();
        await contains(".o_gantt_export_excel").click();
        expect(downloads).toHaveLength(1);
        expect(downloads[0].filename).toBe("Website - Gantt.xlsx");
        expect(downloads[0].mimetype).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        expect(await readBlob(downloads[0].data)).toBe("xlsx bytes");
    });

    test("an export the server cannot build warns instead of downloading", async () => {
        const downloads = [];
        serveGanttData([]);
        onRpc("project.project", "export_gantt_excel", () => ({ error: "No task has planned dates." }));
        patchWithCleanup(downloadFile, { _download: () => downloads.push(true) });
        await mountGantt();
        await contains(".o_gantt_export_excel").click();
        expect(".o_notification_content").toHaveText("Export. No task has planned dates.");
        expect(downloads).toEqual([]);
    });

    test("a moved bar is saved as UTC datetimes kept to whole days", async () => {
        const writes = [];
        const loads = [];
        serveGanttData(loads);
        onRpc("project.task", "write", ({ args }) => {
            writes.push(args);
            return true;
        });
        const gantt = await mountGantt();
        const bar = gantt.itemsDataSet.get("ut_7_1");
        const dropped = { ...bar, start: new Date(bar.start.getTime() + 2.2 * DAY_MS), end: new Date(bar.end.getTime() + 2.2 * DAY_MS) };
        const answers = [];
        await gantt.onItemMove(dropped, (item) => answers.push(item && item.id));
        expect(writes).toEqual([
            [[1], { planned_date_start: "2026-11-18 08:00:00", planned_date_end: "2026-11-20 17:00:00" }],
        ]);
        expect(answers).toEqual(["ut_7_1"]);
        expect(loads).toHaveLength(2);
    });

    test("a move the server refuses puts the bar back and shows why", async () => {
        serveGanttData([]);
        onRpc("project.task", "write", () => {
            throw makeServerError({ message: "This task cannot be planned before its predecessor ends." });
        });
        const gantt = await mountGantt();
        const { left, drop } = await dragBarByDays(gantt, "ut_7_2", -3);
        expect(barLeft("ut_7_2")).toBeLessThan(left - 10);
        await drop();
        await animationFrame();
        expect(".o_notification_content").toHaveText("This task cannot be planned before its predecessor ends.");
        expect(".o_notification_bar").toHaveClass("bg-danger");
        expect(barLeft("ut_7_2")).toBeCloseTo(left, { margin: 1 });
    });

    for (const [direction, days, plannedDay] of [
        ["later", 2, "2026-11-29"],
        ["earlier", -3, "2026-11-24"],
    ]) {
        test(`a milestone dragged ${direction} keeps the hours between its start and its end`, async () => {
            const writes = [];
            serveGanttData([], () => {
                const payload = makePayload();
                payload.tasks[3].planned_date_end = "2026-11-27 17:00:00";
                return payload;
            });
            onRpc("project.task", "write", ({ args }) => {
                writes.push(args);
                return true;
            });
            const gantt = await mountGantt();
            const { drop } = await dragBarByDays(gantt, "ut_0_4", days);
            await drop();
            await animationFrame();
            expect(writes).toEqual([
                [[4], { planned_date_start: `${plannedDay} 08:00:00`, planned_date_end: `${plannedDay} 17:00:00` }],
            ]);
        });
    }

    for (const side of ["start", "end"]) {
        test(`a bar with its ${side} date alone moves that date and makes up no other`, async () => {
            const writes = [];
            serveGanttData([], () => {
                const payload = makePayload();
                withOneDate(payload.tasks[0], side);
                return payload;
            });
            onRpc("project.task", "write", ({ args }) => {
                writes.push(args);
                return true;
            });
            const gantt = await mountGantt();
            const bar = gantt.itemsDataSet.get("ut_7_1");
            const shift = 2.2 * DAY_MS;
            const dropped = { ...bar, start: new Date(bar.start.getTime() + shift), end: new Date(bar.end.getTime() + shift) };
            await gantt.onItemMove(dropped, () => {});
            expect(writes).toEqual([
                [[1], side === "start" ? { planned_date_start: "2026-11-18 08:00:00" } : { planned_date_end: "2026-11-20 17:00:00" }],
            ]);
        });

        test(`a milestone with its ${side} date alone moves that date and makes up no other`, async () => {
            const writes = [];
            serveGanttData([], () => {
                const payload = makePayload();
                withOneDate(payload.tasks[3], side);
                return payload;
            });
            onRpc("project.task", "write", ({ args }) => {
                writes.push(args);
                return true;
            });
            const gantt = await mountGantt();
            const { drop } = await dragBarByDays(gantt, "ut_0_4", 2);
            await drop();
            await animationFrame();
            const movedDate = side === "start" ? "planned_date_start" : "planned_date_end";
            expect(writes).toEqual([[[4], { [movedDate]: "2026-11-29 08:00:00" }]]);
        });
    }

    for (const [side, edge, days, expectedVals] of [
        ["start", "right", 3, { planned_date_start: "2026-11-16 08:00:00", planned_date_end: "2026-11-20 08:00:00" }],
        ["start", "left", -1, { planned_date_start: "2026-11-15 08:00:00" }],
        ["end", "left", -2, { planned_date_start: "2026-11-15 17:00:00", planned_date_end: "2026-11-18 17:00:00" }],
        ["end", "right", 2, { planned_date_end: "2026-11-20 17:00:00" }],
    ]) {
        const resized = Object.keys(expectedVals).length === 2 ? "both dates" : "that date alone";
        test(`resizing the ${edge} edge of a bar with its ${side} date alone saves ${resized}`, async () => {
            const writes = [];
            serveGanttData([], () => {
                const payload = makePayload();
                withOneDate(payload.tasks[0], side);
                return payload;
            });
            onRpc("project.task", "write", ({ args }) => {
                writes.push(args);
                return true;
            });
            const gantt = await mountGantt();
            const { drop } = await dragBarByDays(gantt, "ut_7_1", days, { edge });
            await drop();
            await animationFrame();
            expect(writes).toEqual([[[1], expectedVals]]);
        });
    }

    test("the open icon of a parent row and an unscheduled name open the task form", async () => {
        const actions = [];
        serveGanttData([]);
        mockService("action", { doAction: (action) => actions.push(action) });
        await mountGantt();
        const taskForm = (resId) => ({
            type: "ir.actions.act_window",
            res_model: "project.task",
            res_id: resId,
            views: [[false, "form"]],
            target: "current",
        });
        // a press that reached vis-timeline would fold the row's sub-tasks away too
        await click(".o_gantt_timeline .vis-label.vis-nesting-group .o_gantt_open_task[data-task-id='2']");
        await advanceTime(10);
        await animationFrame();
        expect(actions).toEqual([taskForm(2)]);
        expect(labelTexts()).toInclude("↳ PROJ-3 Build API");

        expect(".o_gantt_unscheduled_name").toHaveCount(0);
        await click(".o_gantt_timeline .vis-label.vis-nesting-group:contains(Unscheduled)");
        await advanceTime(10);
        await animationFrame();
        await click(".o_gantt_timeline .vis-label .o_gantt_unscheduled_name[data-task-id='6']");
        expect(actions).toEqual([taskForm(2), taskForm(6)]);

        await click(".o_gantt_no_dates");
        expect(actions[2].domain).toEqual([["id", "in", [6]]]);
    });

    test("the open icon and an unscheduled name are reached by Tab and open the task form with Enter or Space", async () => {
        const openedIds = [];
        serveGanttData([]);
        mockService("action", { doAction: (action) => openedIds.push(action.res_id) });
        await mountGantt();
        const opener = queryFirst(".o_gantt_timeline .o_gantt_open_task[data-task-id='2']");
        expect(opener).toHaveAttribute("tabindex", "0");
        opener.focus();
        await press("Enter");
        await press(" ");
        await press("a");

        await click(".o_gantt_timeline .vis-label.vis-nesting-group:contains(Unscheduled)");
        await advanceTime(10);
        await animationFrame();
        const unscheduled = queryOne(".o_gantt_timeline .o_gantt_unscheduled_name[data-task-id='6']");
        expect(unscheduled).toHaveAttribute("tabindex", "0");
        unscheduled.focus();
        await press("Enter");
        expect(openedIds).toEqual([2, 2, 6]);
    });

    test("the scale buttons change the time axis", async () => {
        serveGanttData([]);
        const gantt = await mountGantt();
        expect(".o_gantt_scales [data-scale='week']").toHaveClass("active");
        await contains(".o_gantt_scales [data-scale='month']").click();
        expect(".o_gantt_scales [data-scale='month']").toHaveClass("active");
        expect(gantt.timeline.timeAxis.options.timeAxis.scale).toBe("month");
    });

    test("a reload the dashboard asks for keeps the projects, facets, scale and window in place", async () => {
        const loads = [];
        serveGanttData(loads);
        const mountedGantts = [];
        patchWithCleanup(GanttView.prototype, {
            setup() {
                super.setup();
                mountedGantts.push(this);
            },
        });
        class Dashboard extends Component {
            static components = { GanttView };
            static template = xml`
                <GanttView projectId="1" projects="this.projects" reloadCount="this.state.reloadCount"/>`;

            setup() {
                this.projects = PROJECTS;
                this.state = proxy({ reloadCount: 0 });
            }
        }
        const dashboard = await mountWithCleanup(Dashboard);
        await waitFor(".o_gantt_timeline .vis-timeline");
        await animationFrame();
        await contains(".o_gantt_project_add .o_select_menu_toggler").click();
        await contains(".o_select_menu_item:contains(Mobile App)").click();
        await animationFrame();
        await click(".o_gantt_search_input");
        await animationFrame();
        await click(".o_gantt_search_field[data-field='user_names']");
        await animationFrame();
        await click(".o_gantt_search_value:contains(Bob)");
        await animationFrame();
        await contains(".o_gantt_scales [data-scale='month']").click();
        const [gantt] = mountedGantts;
        gantt.timeline.setWindow(localDate(2026, 9, 5), localDate(2026, 9, 31), { animation: false });
        const labels = labelTexts();
        expect(loads).toHaveLength(2);

        dashboard.state.reloadCount++;
        await animationFrame();
        await animationFrame();
        expect(loads).toHaveLength(3);
        expect(loads.at(-1)).toEqual({ project_ids: [1, 2], show_completed: false, include_stage_history: false });
        expect(mountedGantts).toEqual([gantt]);
        expect(queryAllTexts(".o_gantt_project_picker .o_tag")).toEqual(["PROJ - Website", "Mobile App"]);
        expect(".o_gantt_search .o_tag").toHaveText("Assignee: Bob");
        expect(labelTexts()).toEqual(labels);
        expect(".o_gantt_scales [data-scale='month']").toHaveClass("active");
        expect(gantt.timeline.timeAxis.options.timeAxis.scale).toBe("month");
        const { start, end } = gantt.timeline.getWindow();
        expect([start.getTime(), end.getTime()]).toEqual([
            localDate(2026, 9, 5).getTime(),
            localDate(2026, 9, 31).getTime(),
        ]);
    });

    test("the settings the dashboard keeps bring the chart back as it was left", async () => {
        const loads = [];
        serveGanttData(loads, (kwargs) => {
            const payload = makePayload();
            if (kwargs.show_completed) {
                payload.tasks.push(CLOSED_TASK);
            }
            return payload;
        });
        const dashboard = await mountWithCleanup(GanttKeeper);
        await waitFor(".o_gantt_timeline .vis-timeline");
        await animationFrame();
        await contains(".o_gantt_project_add .o_select_menu_toggler").click();
        await contains(".o_select_menu_item:contains(Mobile App)").click();
        await animationFrame();
        await contains(".o_gantt_show_completed").click();
        await animationFrame();
        await contains(".o_gantt_groupings [data-group='stage']").click();
        await animationFrame();
        await click(".o_gantt_search_input");
        await animationFrame();
        await click(".o_gantt_search_field[data-field='user_names']");
        await animationFrame();
        await click(".o_gantt_search_value:contains(Bob)");
        await animationFrame();
        await contains(".o_gantt_scales [data-scale='month']").click();
        await animationFrame();
        const labels = labelTexts();

        dashboard.state.isShown = false;
        await animationFrame();
        expect(".o_gantt_view").toHaveCount(0);
        dashboard.state.isShown = true;
        await waitFor(".o_gantt_timeline .vis-timeline");
        await animationFrame();
        await animationFrame();
        expect(loads.at(-1)).toEqual({ project_ids: [1, 2], show_completed: true, include_stage_history: false });
        expect(queryAllTexts(".o_gantt_project_picker .o_tag")).toEqual(["PROJ - Website", "Mobile App"]);
        expect(".o_gantt_show_completed").toHaveClass("active");
        expect(".o_gantt_groupings [data-group='stage']").toHaveClass("active");
        expect(".o_gantt_search .o_tag").toHaveText("Assignee: Bob");
        expect(".o_gantt_scales [data-scale='month']").toHaveClass("active");
        expect(labelTexts()).toEqual(labels);
    });

    test("the window a chart was left at is the one it comes back to", async () => {
        serveGanttData([]);
        const mountedGantts = [];
        patchWithCleanup(GanttView.prototype, {
            setup() {
                super.setup();
                mountedGantts.push(this);
            },
        });
        const dashboard = await mountWithCleanup(GanttKeeper);
        await waitFor(".o_gantt_timeline .vis-timeline");
        await animationFrame();
        mountedGantts[0].timeline.setWindow(localDate(2026, 9, 5), localDate(2026, 9, 31), { animation: false });
        dashboard.state.isShown = false;
        await animationFrame();
        dashboard.state.isShown = true;
        await waitFor(".o_gantt_timeline .vis-timeline");
        await animationFrame();
        expect(mountedGantts).toHaveLength(2);
        const { start, end } = mountedGantts[1].timeline.getWindow();
        expect([start.getTime(), end.getTime()]).toEqual([
            localDate(2026, 9, 5).getTime(),
            localDate(2026, 9, 31).getTime(),
        ]);
    });

    test("a chart that is gone takes its stage legend and go-to-task list with it", async () => {
        let isRefused = false;
        onRpc("project.project", "get_gantt_chart_data", () => {
            if (isRefused) {
                throw makeServerError({ message: "No access to this project." });
            }
            return makePayload();
        });
        const goToTasks = async () => {
            await click(".o_gantt_search_input");
            await animationFrame();
            return queryAllTexts(".o_gantt_search_task");
        };
        await mountGantt();
        await click(".o_gantt_search_input");
        await edit("proj-3");
        await animationFrame();
        expect(queryAllTexts(".o_gantt_search_task")).toEqual(["PROJ-3 Build API"]);
        expect(queryAllTexts(".o_gantt_legend_stage")).toEqual(["In Progress", "Review"]);

        isRefused = true;
        await contains(".o_gantt_show_completed").click();
        await animationFrame();
        expect(".o_gantt_error p:last").toHaveText("No access to this project.");
        expect(".o_gantt_legend_stage").toHaveCount(0);
        expect(await goToTasks()).toEqual([]);

        isRefused = false;
        await contains(".o_gantt_show_completed").click();
        await animationFrame();
        expect(await goToTasks()).toEqual(["PROJ-3 Build API"]);
        await click(".o_gantt_project_picker .o_tag .o_delete");
        await animationFrame();
        expect(".o_gantt_empty_state").toHaveCount(1);
        expect(".o_gantt_legend_stage").toHaveCount(0);
        expect(await goToTasks()).toEqual([]);
    });

    test("a column toggled before the last one is saved keeps it, and the saves go in turn", async () => {
        const saves = [];
        const firstSave = Promise.withResolvers();
        serveGanttData([]);
        onRpc("res.users", "write", async ({ args }) => {
            saves.push(args[1].gantt_columns);
            if (saves.length === 1) {
                await firstSave.promise;
            }
            return true;
        });
        await mountGantt();
        await contains(".o_gantt_columns_toggle").click();
        await contains(".o_gantt_column_option:contains(Estimate)").click();
        await contains(".o_gantt_column_option:contains(Stage)").click();
        await animationFrame();
        expect(".o_gantt_column_option:contains(Estimate) input").toBeChecked();
        expect(".o_gantt_column_option:contains(Stage) input").toBeChecked();
        expect(saves).toEqual(["end,planned_hours"]);

        firstSave.resolve();
        await animationFrame();
        expect(saves).toEqual(["end,planned_hours", "end,planned_hours,stage"]);
        expect(".o_gantt_timeline .vis-label .o_gantt_cell[data-column='stage']").toHaveCount(5);
    });

    test("a reload answering while a column save is on its way keeps the columns chosen", async () => {
        let storedColumns = "end";
        const save = Promise.withResolvers();
        serveGanttData([], () => makePayload({ columns: storedColumns.split(",") }));
        onRpc("res.users", "write", async ({ args }) => {
            await save.promise;
            storedColumns = args[1].gantt_columns;
            return true;
        });
        const gantt = await mountGantt();
        await contains(".o_gantt_columns_toggle").click();
        await contains(".o_gantt_column_option:contains(Estimate)").click();
        await gantt.loadData({ keepWindow: true });
        await animationFrame();
        expect(gantt.state.columns).toEqual(["end", "planned_hours"]);
        expect(".o_gantt_timeline .vis-label .o_gantt_cell[data-column='planned_hours']").toHaveCount(5);

        save.resolve();
        await animationFrame();
        await gantt.loadData({ keepWindow: true });
        await animationFrame();
        expect(gantt.state.columns).toEqual(["end", "planned_hours"]);
    });

    test("a column save the server refuses puts the stored columns back and shows why", async () => {
        serveGanttData([]);
        onRpc("res.users", "write", () => {
            throw makeServerError({ message: "You cannot change these preferences." });
        });
        const gantt = await mountGantt();
        await contains(".o_gantt_columns_toggle").click();
        await contains(".o_gantt_column_option:contains(Estimate)").click();
        await animationFrame();
        expect(gantt.state.columns).toEqual(["end"]);
        expect(".o_gantt_timeline .vis-label .o_gantt_cell[data-column='planned_hours']").toHaveCount(0);
        expect(".o_notification_content").toHaveText("You cannot change these preferences.");
    });

    test("the columns cannot be toggled before the first load gives the stored ones", async () => {
        const firstLoad = Promise.withResolvers();
        const saves = [];
        serveGanttData([], () => firstLoad.promise.then(() => makePayload({ columns: ["end", "stage"] })));
        onRpc("res.users", "write", ({ args }) => {
            saves.push(args[1].gantt_columns);
            return true;
        });
        await mountWithCleanup(GanttView, { props: { projectId: 1, projects: PROJECTS } });
        expect(".o_gantt_columns_toggle").not.toBeEnabled();
        await click(".o_gantt_columns_toggle");
        await animationFrame();
        expect(".o_gantt_columns_menu").toHaveCount(0);

        firstLoad.resolve();
        await waitFor(".o_gantt_timeline .vis-timeline");
        await animationFrame();
        expect(".o_gantt_columns_toggle").toBeEnabled();
        await contains(".o_gantt_columns_toggle").click();
        await contains(".o_gantt_column_option:contains(Estimate)").click();
        await animationFrame();
        expect(saves).toEqual(["end,planned_hours,stage"]);
    });

    test("a chart gone before its first load ends draws nothing", async () => {
        // the ORM answers a destroyed component never: the script of vis-timeline is what may come late
        const visLoad = Promise.withResolvers();
        patchWithCleanup(visTimeline, { load: () => visLoad.promise });
        const loads = [];
        serveGanttData(loads);
        const renders = [];
        patchWithCleanup(GanttView.prototype, {
            renderTimeline(window) {
                renders.push(window);
                return super.renderTimeline(window);
            },
        });
        const dashboard = await mountWithCleanup(GanttKeeper);
        await animationFrame();
        expect(loads).toHaveLength(1);
        dashboard.state.isShown = false;
        await animationFrame();
        visLoad.resolve(window.vis);
        await animationFrame();
        expect(renders).toEqual([]);
    });

    test("a second press on a handle starts the link over, and nothing of the first is left", async () => {
        const calls = [];
        serveGanttData([]);
        onRpc("project.task", "gantt_add_dependency", ({ args }) => {
            calls.push(args);
            return true;
        });
        await mountGantt();
        await pointerDown(".o_gantt_timeline .vis-item[data-id='ut_7_1'] .o_gantt_dep_handle");
        await pointerDown(".o_gantt_timeline .vis-item[data-id='ut_8_3'] .o_gantt_dep_handle");
        await animationFrame();
        expect(".o_gantt_link_overlay line").toHaveCount(1);
        await pointerUp(".o_gantt_timeline .vis-item[data-id='ut_0_4']");
        await animationFrame();
        expect(calls).toEqual([[[4], 3]]);

        await hover(".o_gantt_timeline .vis-item[data-id='ut_7_2']");
        await animationFrame();
        expect(".o_gantt_link_overlay").toHaveCount(0);
        await pointerUp(".o_gantt_timeline .vis-item[data-id='ut_7_2']");
        await animationFrame();
        expect(calls).toHaveLength(1);
    });
});

describe.tags("mobile");
describe("GanttView on a phone", () => {
    before(() => visTimeline.load());

    test("the chart loads and the toolbar keeps icons with their labels for assistive tech", async () => {
        mockDate("2026-11-18 10:00:00", 1);
        serveGanttData([]);
        await mountGantt();
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(1);
        expect(".o_gantt_export_excel").toHaveAttribute("aria-label", "Export Excel");
        expect(".o_gantt_export_excel span.d-none.d-md-inline").toHaveCount(1);
        expect(labelTexts()).toHaveLength(9);
        const chartWidth = queryOne(".o_gantt_timeline").offsetWidth;
        expect(queryOne(".o_gantt_timeline .vis-panel.vis-left").offsetWidth).toBe(sidebarMaxWidth(chartWidth, 0));
    });

    test("on a 360 px phone the toolbar and the legend fit the screen width", async () => {
        mockDate("2026-11-18 10:00:00", 1);
        await resize({ width: 360 });
        // one word each: a label of several words breaks over two lines rather than overflow
        const stageNames = ["Specifications", "Implementation", "Documentation", "Verification"];
        serveGanttData([], () =>
            makePayload({
                tasks: stageNames.map((stageName, index) =>
                    makeTask({
                        id: index + 1,
                        key: `T-${index + 1}`,
                        name: `Task in ${stageName}`,
                        stage_id: 40 + index,
                        stage_name: stageName,
                        stage_sequence: index,
                        planned_date_start: `2026-11-0${index + 1} 01:00:00`,
                        planned_date_end: `2026-11-1${index} 00:00:00`,
                    })
                ),
                tasks_without_dates: 12,
                unscheduled: [],
            })
        );
        // a tag shrinks no narrower than its longest word: this one leaves the search little room
        await mountGantt({ projectId: 1, projects: [{ id: 1, name: "Manufacturing", key: false }] });
        expect(queryOne(".o_gantt_view").getBoundingClientRect().width).toBe(360);
        expect(queryAllTexts(".o_gantt_project_picker .o_tag")).toEqual(["Manufacturing"]);
        expect(queryAllTexts(".o_gantt_legend_stage")).toEqual(stageNames);
        expect(".o_gantt_no_dates").toHaveText("12 tasks without dates");
        expect(".o_gantt_legend_overlap_item").toHaveCount(1);
        for (const selector of [".o_gantt_toolbar", ".o_gantt_legend"]) {
            const element = queryOne(selector);
            expect(element.clientWidth).toBeGreaterThan(0);
            expect(element.scrollWidth).toBe(element.clientWidth, { message: `${selector}: no sideways scroll` });
            const right = element.getBoundingClientRect().right;
            const overflowing = queryAll(`${selector} *`)
                .filter((child) => child.getBoundingClientRect().right > right + 1)
                .map((child) => child.className);
            expect(overflowing).toEqual([], { message: selector });
        }
    });

    test("on a touch screen a tap shows the bar's link handle, and a touch drag from it links two tasks", async () => {
        mockDate("2026-11-18 10:00:00", 1);
        mockTouch(true);
        const calls = [];
        serveGanttData([]);
        onRpc("project.task", "gantt_add_dependency", ({ args }) => {
            calls.push(args);
            return true;
        });
        const gantt = await mountGantt();
        await showChart(gantt);
        const barOf = (itemId) => queryOne(`.o_gantt_timeline .vis-item[data-id='${itemId}']`);
        const handleOf = (itemId) => queryOne(".o_gantt_dep_handle", { root: barOf(itemId) });
        expect(handleOf("ut_7_1")).not.toBeVisible();

        const barCentre = centreOf(barOf("ut_7_1"));
        await click(elementAt(barCentre), { position: barCentre });
        await animationFrame();
        expect(handleOf("ut_7_1")).toBeVisible();
        expect(handleOf("ut_8_3")).not.toBeVisible();
        expect(getComputedStyle(handleOf("ut_7_1")).touchAction).toBe("none");

        const handleCentre = centreOf(handleOf("ut_7_1"));
        expect(elementAt(handleCentre)).toBe(handleOf("ut_7_1"));
        await pointerDown(elementAt(handleCentre), { position: handleCentre });
        await animationFrame();
        expect(".o_gantt_link_overlay line").toHaveCount(1);
        const targetCentre = centreOf(barOf("ut_8_3"));
        await pointerUp(elementAt(targetCentre), { position: targetCentre });
        await animationFrame();
        expect(calls).toEqual([[[3], 1]]);
    });

    test("a bar narrower than its link handle is still moved by a touch drag on it", async () => {
        mockDate("2026-11-18 10:00:00", 1);
        mockTouch(true);
        const writes = [];
        serveGanttData([], () => {
            const payload = makePayload();
            payload.tasks[2].planned_date_end = "2026-11-20 14:00:00";
            return payload;
        });
        onRpc("project.task", "write", ({ args }) => {
            writes.push(args);
            return true;
        });
        const gantt = await mountGantt();
        await showChart(gantt);
        gantt.timeline.setSelection(["ut_8_3"]);
        await animationFrame();
        const bar = queryOne(".o_gantt_timeline .vis-item[data-id='ut_8_3']");
        expect(bar.offsetWidth).toBeLessThan(queryOne(".o_gantt_dep_handle", { root: bar }).offsetWidth);

        const { drop } = await dragBarByDays(gantt, "ut_8_3", 2);
        await drop();
        await animationFrame();
        expect(writes).toEqual([
            [[3], { planned_date_start: "2026-11-22 08:00:00", planned_date_end: "2026-11-22 14:00:00" }],
        ]);
    });
});
