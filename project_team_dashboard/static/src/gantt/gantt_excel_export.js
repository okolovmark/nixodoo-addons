import { serializeDate } from "@web/core/l10n/dates";
import { _t } from "@web/core/l10n/translation";
import { downloadFile } from "@web/core/network/download";

const { DateTime } = luxon;

const COLUMN_FORMATS = {
    day: { label: "D", group: "MMMM YYYY" },
    week: { label: "w", group: "MMMM YYYY" },
    month: { label: "MMM", group: "YYYY" },
};
export const GANTT_EXPORT_MAX_COLUMNS = 16384;
const XLSX_MIMETYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const LAST_DAY = "9999-12-31";

/** Downloads a file the server answers as {data (base64), filename}. */
export function downloadExcel({ data, filename }) {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    downloadFile(new Blob([bytes], { type: XLSX_MIMETYPE }), filename, XLSX_MIMETYPE);
}

function localDay(date) {
    return date ? serializeDate(DateTime.fromJSDate(date)) : false;
}

/** A bar drawn up to a local midnight covers the day before it, not the day it reaches. */
function lastDrawnDay(start, end) {
    if (!end || end <= start) {
        return localDay(start);
    }
    const drawnEnd = DateTime.fromJSDate(end);
    const isMidnight = drawnEnd.toMillis() === drawnEnd.startOf("day").toMillis();
    return serializeDate(isMidnight ? drawnEnd.minus({ days: 1 }) : drawnEnd);
}

function groupText(label) {
    if (label.kind === "unassigned") {
        return String(_t("Unassigned"));
    }
    return label.kind === "stage" ? `${label.name} (${label.count})` : label.name;
}

/**
 * The Excel export rows of the chart's groups, in display order with every group expanded, the
 * days being the local days the bars are drawn on. The Unscheduled header is left out: the
 * server writes it with the count of the rows it exports.
 *
 * @param {Array} groups the chart's groups, as `buildGanttModel` shapes them
 * @param {Array} items its items
 * @param {Object} context tasks (the loaded ones), stageLegend, showBaseline
 */
export function buildGanttExportRows(groups, items, { tasks, stageLegend, showBaseline }) {
    const tasksById = new Map(tasks.map((task) => [task.id, task]));
    const stageColors = new Map(stageLegend.map((stage) => [stage.stageId, stage.solid]));
    const barsByGroup = new Map();
    const baselinesByGroup = new Map();
    for (const item of items.filter((candidate) => candidate.type !== "background")) {
        const byGroup = String(item.id).startsWith("bl_") ? baselinesByGroup : barsByGroup;
        byGroup.set(item.group, item);
    }
    const colorOf = (stageId) => stageColors.get(stageId || 0) || false;
    const barRow = (kind, group, taskId, label, color) => {
        const bar = barsByGroup.get(group.id) || {};
        return {
            kind,
            level: group.treeLevel || 0,
            task_id: taskId,
            label,
            start_day: localDay(bar.start),
            end_day: lastDrawnDay(bar.start, bar.end),
            color,
            overdue: (bar.className || "").split(" ").includes("gantt-overdue"),
            milestone: bar.type === "point",
        };
    };
    const taskRow = (group) => {
        const { task, prefix, isUnscheduled } = group.label;
        const name = `${prefix || ""}${task.name}`;
        if (isUnscheduled) {
            return barRow("unscheduled", group, task.id, name, false);
        }
        const row = barRow("task", group, task.id, name, colorOf(task.stage_id));
        if (showBaseline) {
            const baseline = baselinesByGroup.get(group.id) || {};
            row.baseline_start = localDay(baseline.start);
            row.baseline_end = lastDrawnDay(baseline.start, baseline.end);
        }
        return row;
    };
    const historyRow = (group) => {
        // sh_<task>_<visit>, or sh_<user>_<task>_<visit> when grouped by user
        const [taskId, visitIndex] = group.id.split("_").slice(-2).map(Number);
        const visit = tasksById.get(taskId)?.stage_history?.[visitIndex];
        return visit && barRow("history", group, taskId, visit.stage_name, colorOf(visit.stage_id));
    };
    const rowOf = (group) => {
        switch (group.label.kind) {
            case "task":
                return taskRow(group);
            case "history":
                return historyRow(group);
            case "unscheduled":
                return null;
            default:
                return barRow("group", group, false, groupText(group.label), false);
        }
    };
    return [...groups]
        .sort((a, b) => a.order - b.order)
        .map(rowOf)
        .filter(Boolean);
}

function nextColumnStart(start, scale) {
    const next = start.clone();
    if (scale !== "week") {
        return next.add(1, scale);
    }
    if (next.weekday() !== 0) {
        return next.weekday(0).add(1, "week");
    }
    next.add(1, "week");
    return next.isSame(start, "month") ? next : next.date(1);
}

// length first, so a 5-digit year orders after the 4-digit ones
function compareIsoDays(a, b) {
    return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The time axis columns the chart draws at `scale` over the rows' days, padded by one unit either
 * side. Stepped as vis-timeline's TimeStep steps them: at Week a column also starts on each month's
 * 1st, unlabelled like the chart's when it is not the week's first day. No column starts after
 * 9999-12-31, and the list stops one column past the most a sheet holds, which the server refuses
 * with its too-many-columns message.
 *
 * @param {Function} axisMoment the moment constructor of the chart's axis, from `weekStartMoment`
 */
export function buildGanttExportColumns(rows, scale, showBaseline, axisMoment) {
    const dayKeys = ["start_day", "end_day", ...(showBaseline ? ["baseline_start", "baseline_end"] : [])];
    const days = rows
        .flatMap((row) => dayKeys.map((key) => row[key]))
        .filter(Boolean)
        .sort(compareIsoDays);
    if (!days.length) {
        return [];
    }
    const momentOf = (day) => {
        const [year, month, date] = day.split("-").map(Number);
        return axisMoment([year, month - 1, date]);
    };
    const formats = COLUMN_FORMATS[scale];
    let start = momentOf(days[0]).subtract(1, scale);
    if (scale === "week") {
        start.weekday(0);
    } else if (scale === "month") {
        start.date(1);
    }
    const isoDay = (day) => day.format("YYYY-MM-DD");
    const paddedEnd = isoDay(momentOf(days.at(-1)).add(1, scale));
    const last = compareIsoDays(paddedEnd, LAST_DAY) < 0 ? paddedEnd : LAST_DAY;
    const columns = [];
    while (compareIsoDays(isoDay(start), last) <= 0 && columns.length <= GANTT_EXPORT_MAX_COLUMNS) {
        columns.push({
            start_day: isoDay(start),
            label: scale === "week" && start.weekday() !== 0 ? "" : start.format(formats.label),
            group: start.format(formats.group),
        });
        start = nextColumnStart(start, scale);
    }
    return columns;
}
