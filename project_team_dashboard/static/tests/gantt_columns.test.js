import { beforeEach, describe, expect, test } from "@odoo/hoot";
import { queryAll, queryAllTexts, resize } from "@odoo/hoot-dom";
import { animationFrame, mockDate } from "@odoo/hoot-mock";
import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import { contains, onRpc, serverState } from "@web/../tests/web_test_helpers";
import { deserializeDate, toLocaleDateString } from "@web/core/l10n/dates";

import { activeColumns } from "@project_team_dashboard/gantt/gantt_model";
import {
    TODAY,
    ganttData,
    ganttTask,
    mountGantt,
    rowCells,
    rowTexts,
    storedAt,
    useVisTimeline,
} from "./gantt_test_helpers";

const EVERY_COLUMN = [
    "assignees",
    "start",
    "end",
    "planned_hours",
    "spent_hours",
    "progress",
    "stage",
    "size",
    "task_type",
    "tags",
];

function columnTask(id, name, values) {
    return ganttTask(id, name, {
        user_names: "Alice Reyes",
        user_list: [{ id: 5, name: "Alice Reyes" }],
        planned_date_start: storedAt(2, 9),
        planned_date_end: storedAt(20, 18),
        planned_day_start: "2026-11-02",
        planned_day_end: "2026-11-20",
        planned_hours: 10,
        effective_hours: 4.5,
        remaining_hours: 5.5,
        progress: 45.45,
        priority_label: "High",
        size_label: "M",
        task_type_label: "Technical Debt",
        tag_names: "Firmware, Customer Visible",
        ...values,
    });
}

function dayText(day) {
    return toLocaleDateString(deserializeDate(day));
}

/** The cells drawn in the row of a task: [text, whether it is red and bold] by column. */
function drawnCells(taskName) {
    const row = queryAll(".o_gantt_timeline .vis-labelset .o_gantt_label").find((label) =>
        label.querySelector(".o_gantt_label_name").textContent.includes(taskName)
    );
    return Object.fromEntries(
        [...row.querySelectorAll(".o_gantt_cell")].map((cell) => [
            cell.dataset.column,
            [cell.textContent, cell.matches(".text-danger.fw-bold")],
        ])
    );
}

defineMailModels();

describe.current.tags("desktop");

describe("Gantt columns", () => {
    useVisTimeline();

    beforeEach(() => {
        mockDate(`${TODAY} 10:00:00`, +9);
    });

    test("the picker offers every column but Priority, in the Gantt's order", async () => {
        await mountGantt(ganttData([columnTask(31, "Reflow profile")], { columns: ["end", "stage"] }));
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
        expect(queryAllTexts(".o_gantt_column_option:has(input:checked)")).toEqual(["End", "Stage"]);
    });

    test("Priority comes first and shows with no column chosen", async () => {
        let columns = [];
        const gantt = await mountGantt(() => ganttData([columnTask(31, "Reflow profile")], { columns }));
        expect(rowTexts(gantt, "t_31")).toEqual({ priority: "High" });
        columns = ["tags", "assignees"];
        await gantt.loadData();
        expect(Object.keys(rowTexts(gantt, "t_31"))).toEqual(["priority", "assignees", "tags"]);
    });

    test("each column shows the task's value as its form does", async () => {
        const task = columnTask(32, "Reflow profile");
        const progresses = { 33: 66.5, 34: 100, 35: 0 };
        const progressTasks = Object.entries(progresses).map(([id, progress]) =>
            columnTask(Number(id), "Reflow profile", { progress })
        );
        const gantt = await mountGantt(ganttData([task, ...progressTasks], { columns: EVERY_COLUMN }));
        expect(rowTexts(gantt, "t_32")).toEqual({
            priority: task.priority_label,
            assignees: task.user_names,
            start: dayText(task.planned_day_start),
            end: dayText(task.planned_day_end),
            planned_hours: "10.0",
            spent_hours: "4.5",
            progress: "45%",
            stage: task.stage_name,
            size: task.size_label,
            task_type: task.task_type_label,
            tags: task.tag_names,
        });
        // a whole percent, rounded as the form's progress bar rounds it
        expect(Object.keys(progresses).map((id) => rowTexts(gantt, `t_${id}`).progress)).toEqual(["67%", "100%", "0%"]);
    });

    test("End is red past its day while the task is open, Start never", async () => {
        const tasks = [
            columnTask(36, "Open and late", { planned_day_end: "2026-11-13" }),
            columnTask(37, "Closed and late", { planned_day_end: "2026-11-13", is_closed: true }),
            columnTask(38, "Due today", { planned_day_end: TODAY }),
        ];
        const gantt = await mountGantt(ganttData(tasks, { columns: ["start", "end"] }));
        const redCells = tasks.map(({ id }) => {
            const { start, end } = rowCells(gantt, `t_${id}`);
            return [start.isOverdue, end.isOverdue];
        });
        expect(redCells).toEqual([
            [false, true],
            [false, false],
            [false, false],
        ]);
    });

    test("grouped by Stage the Stage column is hidden, by user the Assignees, never Priority", async () => {
        const gantt = await mountGantt(ganttData([columnTask(39, "Reflow profile")], { columns: EVERY_COLUMN }), {
            groupBy: "stage",
        });
        const shownKeys = () => activeColumns(gantt.state.columns, gantt.settings.groupBy).map((column) => column.key);
        expect(shownKeys()).toEqual(["priority", ...EVERY_COLUMN.filter((key) => key !== "stage")]);
        gantt.setGroupBy("user");
        expect(shownKeys()).toEqual(["priority", ...EVERY_COLUMN.filter((key) => key !== "assignees")]);
    });

    test("the drawn chart shows the columns, a deadline-only task without Start or End", async () => {
        const planned = columnTask(41, "Reflow profile", { planned_day_end: "2026-11-13" });
        const due = columnTask(42, "Customer audit", {
            is_deadline_only: true,
            date_deadline: "2026-11-18",
            planned_date_start: "2026-11-18 00:00:00",
            planned_date_end: "2026-11-18 00:00:00",
            has_planned_date_start: false,
            has_planned_date_end: false,
            planned_day_start: false,
            planned_day_end: false,
        });
        const someday = columnTask(43, "Someday", { planned_day_start: false, planned_day_end: false });
        const gantt = await mountGantt(
            ganttData([planned, due], { unscheduled: [someday], columns: ["start", "end", "progress", "tags"] })
        );
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(1);
        expect(drawnCells(planned.name)).toEqual({
            priority: [planned.priority_label, false],
            start: [dayText(planned.planned_day_start), false],
            end: [dayText(planned.planned_day_end), true],
            progress: ["45%", false],
            tags: [planned.tag_names, false],
        });
        expect(drawnCells(due.name)).toEqual({
            priority: [due.priority_label, false],
            start: ["", false],
            end: ["", false],
            progress: ["45%", false],
            tags: [due.tag_names, false],
        });
        // the deadline keeps its point
        expect(gantt.itemsDataSet.get("t_42").type).toBe("point");
        // an unscheduled task shows its columns too
        expect(rowTexts(gantt, "us_43").priority).toBe(someday.priority_label);
    });

    test("a task planned only to its End shows no Start, one planned only from its Start no End", async () => {
        const endOnly = columnTask(44, "Audit report", {
            planned_date_start: storedAt(19, 18),
            has_planned_date_start: false,
            planned_day_start: false,
        });
        const startOnly = columnTask(45, "Oven trial", {
            planned_date_end: storedAt(3, 9),
            has_planned_date_end: false,
            planned_day_end: false,
        });
        const gantt = await mountGantt(ganttData([endOnly, startOnly], { columns: ["start", "end"] }));
        expect(rowTexts(gantt, "t_44")).toEqual({
            priority: endOnly.priority_label,
            start: "",
            end: dayText(endOnly.planned_day_end),
        });
        expect(rowTexts(gantt, "t_45")).toEqual({
            priority: startOnly.priority_label,
            start: dayText(startOnly.planned_day_start),
            end: "",
        });
    });

    test("the drawn header row puts Priority first and the columns in the Gantt's order", async () => {
        // the columns show only when they fit in 60% of the chart
        await resize({ width: 1800 });
        const columns = ["tags", "size", "assignees", "progress", "end", "start", "task_type"];
        await mountGantt(ganttData([columnTask(46, "Reflow profile")], { columns }));
        expect(queryAllTexts(".o_gantt_cols_header .o_gantt_cell")).toEqual([
            "Priority",
            "Assignees",
            "Start",
            "End",
            "Progress",
            "Size",
            "Task Type",
            "Tags",
        ]);
    });

    test("the picker saves a new column without Priority and the chart draws it", async () => {
        const writes = [];
        onRpc("res.users", "write", ({ args }) => {
            writes.push(args);
            return true;
        });
        const task = columnTask(47, "Reflow profile");
        const gantt = await mountGantt(ganttData([task], { columns: ["end"] }));
        await contains(".o_gantt_columns_toggle").click();
        await contains(".o_gantt_column_option:contains(Size)").click();
        await animationFrame();
        expect(writes).toEqual([[[serverState.userId], { gantt_columns: "end,size" }]]);
        expect(rowTexts(gantt, "t_47")).toEqual({
            priority: task.priority_label,
            end: dayText(task.planned_day_end),
            size: task.size_label,
        });
    });

    test("grouped by user, a task's row under its assignee shows Priority and no Assignees", async () => {
        const task = columnTask(48, "Reflow profile");
        const gantt = await mountGantt(ganttData([task], { columns: ["assignees", "end", "tags"] }), {
            groupBy: "user",
        });
        expect(rowTexts(gantt, "ut_5_48")).toEqual({
            priority: task.priority_label,
            end: dayText(task.planned_day_end),
            tags: task.tag_names,
        });
    });
});
