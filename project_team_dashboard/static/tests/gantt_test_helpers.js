import { after, before } from "@odoo/hoot";
import { waitFor } from "@odoo/hoot-dom";
import { animationFrame } from "@odoo/hoot-mock";
import { proxy } from "@odoo/owl";
import { mountWithCleanup, onRpc } from "@web/../tests/web_test_helpers";
import { assets } from "@web/core/assets";
import { serializeDateTime } from "@web/core/l10n/dates";

import { GanttView, makeGanttSettings } from "@project_team_dashboard/gantt/gantt_view";
import { visTimeline } from "@project_team_dashboard/gantt/vis_timeline";

const { DateTime } = luxon;

export const TODAY = "2026-11-16";
const PROJECTS = [
    { id: 7, name: "Reflow line" },
    { id: 8, name: "Stencil line" },
];

function forgetVisTimeline() {
    const loadedAssets = assets.documentCaches.get(document);
    for (const url of [...(loadedAssets?.keys() ?? [])].filter((assetUrl) => assetUrl.includes("/vis-timeline/"))) {
        loadedAssets.delete(url);
    }
}

/**
 * Loads vis-timeline for the tests of a describe. Hoot takes `window.vis` away after each test file, while the
 * asset cache would still hold the script as loaded: for the next describe, and for the next file.
 */
export function useVisTimeline() {
    before(() => {
        forgetVisTimeline();
        return visTimeline.load();
    });
    after(forgetVisTimeline);
}

/** An hour of a day of November 2026 on the user's clock, as the server stores it. */
export function storedAt(day, hour) {
    return serializeDateTime(DateTime.local(2026, 11, day, hour));
}

export function ganttTask(id, name, values) {
    return {
        id,
        name,
        key: `TASK-${id}`,
        parent_id: false,
        parent_label: "",
        child_ids: [],
        planned_date_start: false,
        planned_date_end: false,
        has_planned_date_start: true,
        has_planned_date_end: true,
        stage_id: 3,
        stage_name: "Backlog",
        stage_sequence: 1,
        is_closed: false,
        is_overdue: false,
        is_deadline_only: false,
        user_names: "",
        user_list: [],
        planned_hours: 0,
        effective_hours: 0,
        remaining_hours: 0,
        progress: 0,
        task_type: "task",
        can_write: true,
        ...values,
    };
}

export function ganttData(tasks, values) {
    return {
        tasks,
        unscheduled: [],
        tasks_without_dates: 0,
        today: TODAY,
        columns: [],
        is_project_manager: false,
        ...values,
    };
}

/** Mounts the chart of project 7 without waiting for its load; `answer` is the server's or a function of it. */
export function mountLoadingGantt(answer, settings) {
    onRpc("project.project", "get_gantt_chart_data", ({ kwargs }) =>
        typeof answer === "function" ? answer(kwargs) : answer
    );
    return mountWithCleanup(GanttView, {
        props: {
            projects: PROJECTS,
            settings: proxy(makeGanttSettings({ projectIds: [7], groupBy: "task", ...settings })),
        },
    });
}

/** Draws the chart with the real vis-timeline. */
export async function mountGantt(answer, settings) {
    const gantt = await mountLoadingGantt(answer, settings);
    await waitFor(".o_gantt_timeline .vis-timeline, .o_gantt_empty_state, .o_gantt_error");
    await animationFrame();
    // the columns follow vis-timeline's redraw on the next frame
    await animationFrame();
    return gantt;
}

/** The value columns of a row by their key: {text, isOverdue, ...} as the row's label draws them. */
export function rowCells(gantt, rowId) {
    return Object.fromEntries(gantt.groupsDataSet.get(rowId).label.cells.map((cell) => [cell.key, cell]));
}

export function rowTexts(gantt, rowId) {
    return Object.fromEntries(gantt.groupsDataSet.get(rowId).label.cells.map((cell) => [cell.key, cell.text]));
}
