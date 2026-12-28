import { before, beforeEach, describe, expect, test } from "@odoo/hoot";
import { queryAllTexts, resize, waitFor } from "@odoo/hoot-dom";
import { animationFrame, mockDate, mockTimeZone } from "@odoo/hoot-mock";
import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import {
    allowTranslations,
    contains,
    makeServerError,
    mockService,
    onRpc,
    patchWithCleanup,
} from "@web/../tests/web_test_helpers";
import { deserializeDateTime } from "@web/core/l10n/dates";
import { downloadFile } from "@web/core/network/download";

import {
    GANTT_EXPORT_MAX_COLUMNS,
    buildGanttExportColumns,
    buildGanttExportRows,
} from "@project_team_dashboard/gantt/gantt_excel_export";
import { weekStartMoment } from "@project_team_dashboard/gantt/gantt_model";
import { visTimeline } from "@project_team_dashboard/gantt/vis_timeline";
import {
    TODAY,
    ganttData,
    ganttTask,
    mountGantt,
    mountLoadingGantt,
    storedAt,
    useVisTimeline,
} from "./gantt_test_helpers";

const { DateTime } = luxon;

const LOADING_MESSAGE = "The Gantt chart is still loading. Export again once it is shown.";
const NO_PROJECT_MESSAGE = "Please select a project first.";

defineMailModels();

describe.current.tags("desktop");

describe("Gantt Excel export rows", () => {
    const LAYER = { id: 11, name: "Layer", stage_id: 3, is_overdue: true, is_closed: false };
    const SUB = {
        id: 12,
        name: "Sub",
        stage_id: 4,
        stage_history: [
            { stage_id: 3, stage_name: "Backlog" },
            { stage_id: 4, stage_name: "Review" },
        ],
    };
    const LATER = { id: 13, name: "Later", stage_id: 4, is_overdue: true, is_closed: true };
    const STAGE_LEGEND = [
        { stageId: 3, name: "Backlog", solid: "#5dade2", light: "rgba(93,173,226,0.3)" },
        { stageId: 4, name: "Review", solid: "#2ecb71", light: "rgba(46,203,113,0.3)" },
    ];
    const [BACKLOG_COLOR, REVIEW_COLOR] = STAGE_LEGEND.map((stage) => stage.solid);

    beforeEach(() => {
        allowTranslations();
        mockTimeZone(+9);
    });

    /** The instant of a day of November 2026 on the user's clock. */
    function at(day, hour = 0, minute = 0) {
        return DateTime.local(2026, 11, day, hour, minute).toJSDate();
    }

    function exportRows(groups, items, context) {
        return buildGanttExportRows(groups, items, {
            tasks: [LAYER, SUB, LATER],
            stageLegend: STAGE_LEGEND,
            showBaseline: false,
            ...context,
        });
    }

    function taskGroup(id, order, treeLevel, task, label) {
        return { id, order, treeLevel, label: { kind: "task", task, prefix: "", ...label } };
    }

    function historyGroup(id, order, treeLevel, stageName) {
        return { id, order, treeLevel, label: { kind: "history", stageName } };
    }

    function bar(groupId, start, end, className = "gantt-stage") {
        return { id: groupId, group: groupId, type: "range", start, end, className };
    }

    function drawnDays(rows) {
        return rows.map((row) => [row.start_day, row.end_day]);
    }

    test("rows follow the display order and a collapsed group still lists its rows", () => {
        const groups = [
            taskGroup("ut_0_13", 4, 1, LATER),
            { ...taskGroup("ut_5_12", 2, 2, SUB), visible: false },
            {
                id: "user_5",
                order: 0,
                showNested: false,
                nestedGroups: ["ut_5_11"],
                label: { kind: "user", name: "Dev One" },
            },
            { id: "user_unassigned", order: 3, label: { kind: "unassigned" } },
            { ...taskGroup("ut_5_11", 1, 1, LAYER), visible: false, showNested: false, nestedGroups: ["ut_5_12"] },
        ];
        const items = ["ut_0_13", "ut_5_12", "ut_5_11"].map((id) => bar(id, at(12, 10), at(17, 9)));
        const rows = exportRows(groups, items);
        expect(rows.map((row) => [row.kind, row.level, row.task_id, row.label])).toEqual([
            ["group", 0, false, "Dev One"],
            ["task", 1, 11, "Layer"],
            ["task", 2, 12, "Sub"],
            ["group", 0, false, "Unassigned"],
            ["task", 1, 13, "Later"],
        ]);
    });

    test("a task row carries the local days of its bar, its stage colour and overdue flag", () => {
        // 06:00 on the user's clock is stored on the UTC day before, so reading UTC days fails
        const rows = exportRows(
            [taskGroup("t_11", 0, 0, LAYER), taskGroup("t_13", 1, 0, LATER)],
            [
                bar("t_11", at(17, 6), at(20, 12), "gantt-stage gantt-overdue"),
                {
                    id: "t_13",
                    group: "t_13",
                    type: "point",
                    start: at(25),
                    className: "gantt-stage gantt-milestone",
                },
            ]
        );
        expect(rows[0]).toEqual({
            kind: "task",
            level: 0,
            task_id: 11,
            label: "Layer",
            start_day: "2026-11-17",
            end_day: "2026-11-20",
            color: BACKLOG_COLOR,
            overdue: true,
            milestone: false,
        });
        // a point ends on the day it starts and is exported as a milestone
        expect(drawnDays([rows[1]])).toEqual([["2026-11-25", "2026-11-25"]]);
        expect(rows[1].overdue).toBe(false);
        expect(rows[1].milestone).toBe(true);
    });

    test("a bar ending at local midnight ends on the day before", () => {
        const rows = exportRows(
            [LAYER, SUB, LATER].map((task, order) => taskGroup(`t_${task.id}`, order, 0, task)),
            [bar("t_11", at(12, 9), at(17)), bar("t_12", at(12, 9), at(17, 0, 30)), bar("t_13", at(17), at(17))]
        );
        expect(drawnDays(rows)).toEqual([
            ["2026-11-12", "2026-11-16"],
            ["2026-11-12", "2026-11-17"],
            ["2026-11-17", "2026-11-17"],
        ]);
    });

    test("overdue and milestone follow the drawn item, not the task", () => {
        const overdueMilestone = { ...LAYER, task_type: "milestone" };
        expect(overdueMilestone.is_overdue && !overdueMilestone.is_closed).toBe(true);
        const [row] = exportRows(
            [taskGroup("t_11", 0, 0, overdueMilestone)],
            [bar("t_11", at(12, 10), at(17, 10), "gantt-stage gantt-summary")],
            { tasks: [overdueMilestone] }
        );
        // drawn as its stage history span
        expect([row.overdue, row.milestone]).toEqual([false, false]);
    });

    test("by-stage groups export their stage name and count", () => {
        const rows = exportRows(
            [
                {
                    id: "stage_3",
                    order: 0,
                    showNested: true,
                    nestedGroups: ["t_11", "t_13"],
                    label: { kind: "stage", name: "Backlog", count: 2 },
                },
                taskGroup("t_11", 1, 1, LAYER),
                taskGroup("t_13", 2, 1, LATER),
            ],
            []
        );
        expect(rows.map((row) => [row.kind, row.level, row.task_id, row.label])).toEqual([
            ["group", 0, false, "Backlog (2)"],
            ["task", 1, 11, "Layer"],
            ["task", 1, 13, "Later"],
        ]);
    });

    test("stage history rows outside the user grouping are found by their task", () => {
        const rows = exportRows(
            [
                taskGroup("t_12", 0, 0, SUB),
                historyGroup("sh_12_0", 1, 1, "Backlog"),
                historyGroup("sh_12_1", 2, 1, "Review"),
            ],
            []
        );
        expect(rows.map((row) => [row.kind, row.task_id, row.label, row.color])).toEqual([
            ["task", 12, "Sub", REVIEW_COLOR],
            ["history", 12, "Backlog", BACKLOG_COLOR],
            ["history", 12, "Review", REVIEW_COLOR],
        ]);
    });

    test("stage history rows carry the visit's stage under their task", () => {
        const rows = exportRows(
            [
                taskGroup("ut_5_12", 0, 1, SUB),
                historyGroup("sh_5_12_0", 1, 2, "Backlog"),
                historyGroup("sh_5_12_1", 2, 2, "Review"),
            ],
            [
                bar("ut_5_12", at(1, 9), at(9, 9)),
                bar("sh_5_12_0", at(1, 9), at(4, 9)),
                bar("sh_5_12_1", at(4, 9), at(9, 9)),
            ]
        );
        expect(
            rows
                .slice(1)
                .map((row) => [row.kind, row.level, row.task_id, row.label, row.color, row.start_day, row.end_day])
        ).toEqual([
            ["history", 2, 12, "Backlog", BACKLOG_COLOR, "2026-11-01", "2026-11-04"],
            ["history", 2, 12, "Review", REVIEW_COLOR, "2026-11-04", "2026-11-09"],
        ]);
    });

    test("unscheduled tasks are rows without days and their header is left to the server", () => {
        const rows = exportRows(
            [
                { ...taskGroup("us_13", 6, 1, LATER, { isUnscheduled: true }), visible: false },
                {
                    id: "unscheduled",
                    order: 5,
                    showNested: false,
                    nestedGroups: ["us_13"],
                    label: { kind: "unscheduled", count: 1 },
                },
            ],
            []
        );
        expect(rows).toEqual([
            {
                kind: "unscheduled",
                level: 1,
                task_id: 13,
                label: "Later",
                start_day: false,
                end_day: false,
                color: false,
                overdue: false,
                milestone: false,
            },
        ]);
    });

    test("a shown baseline gives each task row its days, the project prefixes the label", () => {
        const groups = [
            taskGroup("t_11", 0, 0, LAYER, { prefix: "Alpha | " }),
            // the chart gives no prefix to a task without a project name
            taskGroup("t_13", 1, 0, LATER),
        ];
        const items = [
            bar("t_11", at(12, 10), at(17, 9)),
            bar("t_13", at(12, 10), at(17, 9)),
            { id: "bl_t_11", group: "t_11", type: "range", start: at(10, 9), end: at(14, 18) },
        ];
        const rows = exportRows(groups, items, { showBaseline: true });
        expect(rows.map((row) => [row.label, row.baseline_start, row.baseline_end])).toEqual([
            ["Alpha | Layer", "2026-11-10", "2026-11-14"],
            ["Later", false, false],
        ]);
        expect("baseline_start" in exportRows(groups, items)[0]).toBe(false);
    });

    test("a baseline ending at local midnight ends on the day before, as its bar does", () => {
        const [row] = exportRows(
            [taskGroup("t_11", 0, 0, LAYER)],
            [
                bar("t_11", at(12, 9), at(17)),
                { id: "bl_t_11", group: "t_11", type: "range", start: at(12, 9), end: at(17) },
            ],
            { showBaseline: true }
        );
        expect([row.baseline_start, row.baseline_end]).toEqual(["2026-11-12", "2026-11-16"]);
        // a task ending on its baseline shows no slip
        expect(row.baseline_end).toBe(row.end_day);
    });
});

describe("Gantt Excel export columns", () => {
    let moment;

    useVisTimeline();
    before(async () => {
        ({ moment } = await visTimeline.load());
    });

    function exportColumns(rows, scale, { showBaseline = false, weekStart = 1 } = {}) {
        return buildGanttExportColumns(rows, scale, showBaseline, weekStartMoment(moment, weekStart));
    }

    function startDays(columns) {
        return columns.map((column) => column.start_day);
    }

    function taskRow(startDay, endDay) {
        return { kind: "task", start_day: startDay, end_day: endDay };
    }

    test("day columns run a day either side of the rows' days", () => {
        const rows = [
            { kind: "group", start_day: false, end_day: false },
            taskRow("2026-11-12", "2026-11-14"),
            taskRow("2026-11-13", "2026-11-16"),
        ];
        expect(exportColumns(rows, "day")).toEqual(
            [11, 12, 13, 14, 15, 16, 17].map((day) => ({
                start_day: `2026-11-${day}`,
                label: String(day),
                group: "November 2026",
            }))
        );
    });

    test("week columns start on the locale's first weekday and on a month's 1st", () => {
        const rows = [taskRow("2026-09-30", "2026-10-02")];
        const weekStarts = [
            [1, ["2026-09-21", "2026-09-28", "2026-10-05"]],
            [7, ["2026-09-20", "2026-09-27", "2026-10-04"]],
        ];
        for (const [weekStart, [first, second, last]] of weekStarts) {
            // a week of padding either side, the 1st unlabelled as on the chart
            expect(exportColumns(rows, "week", { weekStart })).toEqual([
                { start_day: first, label: "39", group: "September 2026" },
                { start_day: second, label: "40", group: "September 2026" },
                { start_day: "2026-10-01", label: "", group: "October 2026" },
                { start_day: last, label: "41", group: "October 2026" },
            ]);
        }
    });

    test("month columns run a month either side", () => {
        expect(exportColumns([taskRow("2026-11-12", "2026-12-03")], "month")).toEqual([
            { start_day: "2026-10-01", label: "Oct", group: "2026" },
            { start_day: "2026-11-01", label: "Nov", group: "2026" },
            { start_day: "2026-12-01", label: "Dec", group: "2026" },
            { start_day: "2027-01-01", label: "Jan", group: "2027" },
        ]);
    });

    test("the months are named in the user's language", () => {
        const axisMoment = weekStartMoment(moment, 1, "fr-FR");
        const [column] = buildGanttExportColumns([taskRow("2026-11-12", "2026-11-12")], "day", false, axisMoment);
        expect(column.group).toBe("novembre 2026");
    });

    test("baseline days widen the columns only when the baseline is shown", () => {
        const rows = [
            { ...taskRow("2026-11-12", "2026-11-14"), baseline_start: "2026-11-05", baseline_end: "2026-11-20" },
        ];
        const span = (showBaseline) => {
            const days = startDays(exportColumns(rows, "day", { showBaseline }));
            return [days[0], days.at(-1)];
        };
        expect(span(false)).toEqual(["2026-11-11", "2026-11-15"]);
        expect(span(true)).toEqual(["2026-11-04", "2026-11-21"]);
    });

    test("rows without days give no columns", () => {
        const rows = [
            { kind: "group", start_day: false, end_day: false },
            { kind: "unscheduled", start_day: false, end_day: false },
        ];
        expect(exportColumns(rows, "week", { showBaseline: true })).toEqual([]);
    });

    test("a range wider than a sheet stops one column past GANTT_EXPORT_MAX_COLUMNS", () => {
        const rows = [taskRow("2026-11-12", "2026-11-14"), taskRow("9999-12-30", "9999-12-30")];
        const columns = exportColumns(rows, "day");
        expect(columns).toHaveLength(GANTT_EXPORT_MAX_COLUMNS + 1);
        expect(columns[0].start_day).toBe("2026-11-11");
    });

    test("a 5-digit year sorts after the 4-digit ones", () => {
        expect(startDays(exportColumns([taskRow("9999-11-15", "10000-01-01")], "month"))).toEqual([
            "9999-10-01",
            "9999-11-01",
            "9999-12-01",
        ]);
    });

    test("columns at the edges of the days the server reads start on days it parses", () => {
        const cases = [
            ["month", "9999-12-30"],
            ["day", "9999-12-30"],
            ["week", "9999-12-30"],
            ["month", "1900-01-10"],
            ["day", "1900-01-02"],
            ["week", "1900-01-02"],
        ];
        for (const [scale, day] of cases) {
            const days = startDays(exportColumns([taskRow(day, day)], scale));
            expect(
                days.filter((startDay) => !/^\d{4}-\d{2}-\d{2}$/.test(startDay) || !DateTime.fromISO(startDay).isValid)
            ).toEqual([]);
            expect(days.length > 0 && days[0] <= day).toBe(true);
        }
        const lastDays = (scale) => startDays(exportColumns([taskRow("9999-12-30", "9999-12-30")], scale));
        expect(lastDays("day")).toEqual(["9999-12-29", "9999-12-30", "9999-12-31"]);
        expect(lastDays("month")).toEqual(["9999-11-01", "9999-12-01"]);
    });
});

/** Records the export requests and what the user is told: {calls, messages}. */
function recordExports() {
    const exports = { calls: [], messages: [] };
    onRpc("project.project", "export_gantt_excel", ({ args }) => {
        exports.calls.push(args);
        return { data: btoa("xlsx bytes"), filename: "Gantt.xlsx" };
    });
    mockService("notification", {
        add: (message) => {
            exports.messages.push(String(message));
            return () => {};
        },
    });
    patchWithCleanup(downloadFile, { _download: () => {} });
    return exports;
}

function plannedTask(id, name, values) {
    return ganttTask(id, name, { planned_date_start: storedAt(2, 9), planned_date_end: storedAt(4, 18), ...values });
}

describe("Gantt Excel export request", () => {
    useVisTimeline();

    beforeEach(() => {
        mockDate(`${TODAY} 10:00:00`, +9);
    });

    test("the export sends the stage legend the chart drew", async () => {
        const { calls } = recordExports();
        const gantt = await mountGantt(ganttData([plannedTask(11, "Layer")]));
        await contains(".o_gantt_export_excel").click();
        await animationFrame();
        expect(queryAllTexts(".o_gantt_legend_stage")).toEqual(["Backlog"]);
        expect(calls).toHaveLength(1);
        expect(calls[0][2].stage_legend).toEqual([{ name: "Backlog", color: gantt.state.stageLegend[0].solid }]);
    });

    test("a chart left with nothing to draw is destroyed and exports no rows", async () => {
        const { calls } = recordExports();
        let tasks = [plannedTask(11, "Layer")];
        const gantt = await mountGantt(() => ganttData(tasks));
        tasks = [];
        await gantt.loadData();
        await animationFrame();
        expect(".o_gantt_empty_state").toHaveCount(1);
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(0);
        await gantt.exportExcel();
        // the last chart's groups are not exported
        expect(calls.map(([projectIds, rows, options]) => [projectIds, rows, options.columns])).toEqual([[[7], [], []]]);
    });

    test("the options send each legend stage with its solid colour, the scale, its columns and the chart's", async () => {
        const { calls } = recordExports();
        const tasks = [
            plannedTask(11, "Layer"),
            plannedTask(12, "Sub", { stage_id: 4, stage_name: "Review", stage_sequence: 2 }),
        ];
        const gantt = await mountGantt(ganttData(tasks, { columns: ["end", "tags"] }), {
            scale: "month",
            showBaseline: true,
        });
        await gantt.exportExcel();
        const [backlog, review] = gantt.state.stageLegend;
        expect(calls[0][2]).toEqual({
            show_baseline: true,
            stage_legend: [
                { name: "Backlog", color: backlog.solid },
                { name: "Review", color: review.solid },
            ],
            scale: "month",
            columns: [
                { start_day: "2026-10-01", label: "Oct", group: "2026" },
                { start_day: "2026-11-01", label: "Nov", group: "2026" },
                { start_day: "2026-12-01", label: "Dec", group: "2026" },
            ],
            chart_columns: ["priority", "end", "tags"],
        });
    });

    test("the export sends the keys of the chart's own columns in its order, Priority first", async () => {
        const { calls } = recordExports();
        const columns = ["tags", "end", "assignees", "planned_hours"];
        const gantt = await mountGantt(ganttData([plannedTask(11, "Layer")], { columns }));
        await gantt.exportExcel();
        expect(calls[0][2].chart_columns).toEqual(["priority", "assignees", "end", "planned_hours", "tags"]);
    });

    test("grouped by Stage the export leaves Stage out, grouped by user Assignees", async () => {
        const { calls } = recordExports();
        const columns = ["assignees", "end", "stage"];
        const gantt = await mountGantt(ganttData([plannedTask(11, "Layer")], { columns }));
        for (const groupBy of ["task", "stage", "user"]) {
            gantt.setGroupBy(groupBy);
            await gantt.exportExcel();
        }
        expect(calls.map(([, , options]) => options.chart_columns)).toEqual([
            ["priority", "assignees", "end", "stage"],
            ["priority", "assignees", "end"],
            ["priority", "end", "stage"],
        ]);
    });

    test("export waits for a Gantt load in flight", async () => {
        const { calls, messages } = recordExports();
        const load = Promise.withResolvers();
        const gantt = await mountLoadingGantt(() => load.promise);
        await gantt.exportExcel();
        expect([messages, calls]).toEqual([[LOADING_MESSAGE], []]);

        load.resolve(ganttData([]));
        await waitFor(".o_gantt_empty_state");
        await gantt.exportExcel();
        expect(messages).toHaveLength(1);
        expect(calls).toEqual([
            [
                [7],
                [],
                { show_baseline: false, stage_legend: [], scale: "week", columns: [], chart_columns: ["priority"] },
            ],
        ]);
    });

    test("export sends the projects the chart shows, none once every project tag is removed", async () => {
        const { calls, messages } = recordExports();
        const gantt = await mountGantt(ganttData([plannedTask(11, "Layer")]));
        await gantt.exportExcel();
        gantt.removeProject(7);
        await gantt.exportExcel();
        const exportedProjectIds = () => calls.map(([projectIds]) => projectIds);
        expect([exportedProjectIds(), messages]).toEqual([[[7]], [NO_PROJECT_MESSAGE]]);
        gantt.addProject(8);
        await waitFor(".o_gantt_timeline .vis-timeline");
        await gantt.exportExcel();
        expect(exportedProjectIds()).toEqual([[7], [8]]);
    });

    test("a load answering after its last project tag was removed draws nothing and exports nothing", async () => {
        const { calls, messages } = recordExports();
        const load = Promise.withResolvers();
        const gantt = await mountLoadingGantt(() => load.promise);
        await gantt.exportExcel();
        gantt.removeProject(7);
        load.resolve(ganttData([plannedTask(11, "Layer")]));
        await animationFrame();
        await gantt.exportExcel();
        // refused as loading, then as projectless
        expect([messages, calls]).toEqual([[LOADING_MESSAGE, NO_PROJECT_MESSAGE], []]);
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(0);
    });

    test("a scale change after the last project tag was removed draws nothing and exports nothing", async () => {
        const { calls, messages } = recordExports();
        const gantt = await mountGantt(ganttData([plannedTask(11, "Layer")]));
        gantt.removeProject(7);
        gantt.setScale("month");
        await animationFrame();
        await gantt.exportExcel();
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(0);
        expect([messages, calls]).toEqual([[NO_PROJECT_MESSAGE], []]);
    });

    test("removing the last project tag hides the tasks-without-dates badge", async () => {
        const gantt = await mountGantt(ganttData([plannedTask(11, "Layer")], { tasks_without_dates: 2 }));
        expect(".o_gantt_no_dates").toHaveCount(1);
        gantt.removeProject(7);
        await animationFrame();
        expect(".o_gantt_no_dates").toHaveCount(0);
    });

    test("the late answer of an older load changes neither the rows nor the projects exported", async () => {
        const { calls } = recordExports();
        const loads = { 7: Promise.withResolvers(), "7,8": Promise.withResolvers() };
        const gantt = await mountLoadingGantt(({ project_ids }) => loads[project_ids.join()].promise);
        gantt.addProject(8);
        loads["7,8"].resolve(ganttData([plannedTask(11, "Layer"), plannedTask(12, "Stencil")]));
        await waitFor(".o_gantt_timeline .vis-timeline");
        loads[7].resolve(ganttData([plannedTask(11, "Layer")]));
        await animationFrame();
        await gantt.exportExcel();
        expect(calls.map(([projectIds, rows]) => [projectIds, rows.map((row) => row.task_id)])).toEqual([
            [
                [7, 8],
                [11, 12],
            ],
        ]);
    });

    test("export is refused while the chart loads, then sends the drawn rows, none after a failed load", async () => {
        const { calls, messages } = recordExports();
        let load = Promise.withResolvers();
        const gantt = await mountLoadingGantt(() => load.promise, { scale: "month" });
        await gantt.exportExcel();
        expect([messages, calls]).toEqual([[LOADING_MESSAGE], []]);
        load.resolve(ganttData([plannedTask(11, "Layer")]));
        await waitFor(".o_gantt_timeline .vis-timeline");
        await gantt.exportExcel();
        const [, rows, options] = calls[0];
        expect(rows.map((row) => row.task_id)).toEqual([11]);
        expect(options.scale).toBe("month");
        expect(options.columns).toHaveLength(3);

        load = Promise.withResolvers();
        const reload = gantt.loadData();
        await gantt.exportExcel();
        expect(messages).toEqual([LOADING_MESSAGE, LOADING_MESSAGE]);
        load.reject(makeServerError({ message: "Server unreachable" }));
        await reload;
        await gantt.exportExcel();
        // no rows left from the last chart
        expect(calls.map(([, exportedRows]) => exportedRows.length)).toEqual([1, 0]);
    });
});

describe("Gantt Excel export of the drawn chart", () => {
    useVisTimeline();

    beforeEach(() => {
        mockDate(`${TODAY} 10:00:00`, +9);
    });

    function localDay(stored) {
        return deserializeDateTime(stored).toISODate();
    }

    test("each drawn row exports its kind, level, task, label, days, colour and marks", async () => {
        const devOne = { user_list: [{ id: 5, name: "Dev One" }], user_names: "Dev One" };
        // 06:00 on the user's clock is stored on the UTC day before, so reading UTC days fails
        const visits = [
            { stage_id: 3, stage_name: "Backlog", stage_sequence: 1, start: storedAt(3, 6), end: storedAt(5, 9) },
            { stage_id: 4, stage_name: "Review", stage_sequence: 2, start: storedAt(5, 9), end: storedAt(8, 6) },
        ].map((visit) => ({ ...visit, is_closed: false }));
        const parent = ganttTask(21, "Parent", {
            ...devOne,
            child_ids: [22],
            planned_date_start: storedAt(2, 6),
            planned_date_end: storedAt(10, 18),
            baseline_date_start: storedAt(1, 9),
            baseline_date_end: storedAt(8, 6),
        });
        const sub = ganttTask(22, "Sub", {
            ...devOne,
            parent_id: parent.id,
            stage_id: 4,
            stage_name: "Review",
            stage_sequence: 2,
            planned_date_start: storedAt(6, 9),
            planned_date_end: storedAt(9, 18),
            stage_history: visits,
        });
        const late = ganttTask(23, "Late", {
            is_overdue: true,
            planned_date_start: storedAt(4, 9),
            planned_date_end: storedAt(6, 18),
        });
        const due = ganttTask(24, "Due", {
            is_deadline_only: true,
            date_deadline: "2026-11-20",
            planned_date_start: "2026-11-20 00:00:00",
            planned_date_end: "2026-11-20 00:00:00",
            has_planned_date_start: false,
            has_planned_date_end: false,
        });
        const someday = ganttTask(25, "Someday");
        const gantt = await mountGantt(ganttData([parent, sub, late, due], { unscheduled: [someday] }), {
            groupBy: "user",
            showStageHistory: true,
            showBaseline: true,
        });
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(1);
        const colors = new Map(gantt.state.stageLegend.map((stage) => [stage.stageId, stage.solid]));
        const rows = gantt.excelExportRows();
        // a task with stage history spans its visits; the Unscheduled header is left to the server
        expect(
            rows.map((row) => [
                row.kind,
                row.level,
                row.task_id,
                row.label,
                row.start_day,
                row.end_day,
                row.color,
                row.overdue,
                row.milestone,
            ])
        ).toEqual([
            ["group", 0, false, "Dev One", false, false, false, false, false],
            ["task", 1, 21, "Parent", "2026-11-02", "2026-11-10", colors.get(3), false, false],
            ["task", 2, 22, "Sub", "2026-11-03", "2026-11-08", colors.get(4), false, false],
            ["history", 3, 22, "Backlog", "2026-11-03", "2026-11-05", colors.get(3), false, false],
            ["history", 3, 22, "Review", "2026-11-05", "2026-11-08", colors.get(4), false, false],
            ["group", 0, false, "Unassigned", false, false, false, false, false],
            ["task", 1, 23, "Late", "2026-11-04", "2026-11-06", colors.get(3), true, false],
            ["task", 1, 24, "Due", "2026-11-20", "2026-11-20", colors.get(3), false, true],
            ["unscheduled", 1, 25, "Someday", false, false, false, false, false],
        ]);
        expect(
            rows
                .filter((row) => row.kind === "task")
                .map((row) => [row.task_id, row.baseline_start, row.baseline_end])
        ).toEqual([
            [21, localDay(parent.baseline_date_start), localDay(parent.baseline_date_end)],
            [22, false, false],
            [23, false, false],
            [24, false, false],
        ]);
    });

    test("a redraw keeps its new chart, one with nothing to draw leaves no chart to export", async () => {
        let tasks = [plannedTask(21, "Layer")];
        const gantt = await mountGantt(() => ganttData(tasks));
        const firstTimeline = gantt.timeline;
        gantt.renderTimeline();
        expect(gantt.timeline && gantt.timeline !== firstTimeline).toBe(true);
        expect(gantt.excelExportRows()).toHaveLength(1);
        tasks = [];
        await gantt.loadData();
        await animationFrame();
        expect(".o_gantt_empty_state").toHaveCount(1);
        expect([gantt.timeline, gantt.excelExportRows()]).toEqual([null, []]);
    });

    test("a chart too narrow to show its columns folds them away and still exports them", async () => {
        const { calls } = recordExports();
        await resize({ width: 420 });
        const columns = ["tags", "assignees", "end"];
        const gantt = await mountGantt(ganttData([plannedTask(21, "Layer")], { columns }));
        expect(".o_gantt_timeline").toHaveClass("o_gantt_cols_off");
        await gantt.exportExcel();
        expect(calls[0][2].chart_columns).toEqual(["priority", "assignees", "end", "tags"]);
    });
});
