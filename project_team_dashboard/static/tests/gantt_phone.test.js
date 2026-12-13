import { sidebarMaxWidth } from "@project_team_dashboard/gantt/gantt_model";
import { visTimeline } from "@project_team_dashboard/gantt/vis_timeline";
import { animationFrame, before, click, describe, expect, mockDate, mockTouch, pointerDown, pointerUp, queryAll, queryAllTexts, queryOne, resize, test } from "@odoo/hoot";
import { onRpc } from "@web/../tests/web_test_helpers";
import {
    centreOf,
    dragBarByDays,
    elementAt,
    labelTexts,
    makePayload,
    makeTask,
    mountGantt,
    serveGanttData,
    showChart,
} from "@project_team_dashboard/../tests/gantt_fixtures";
import { defineMailModels } from "@mail/../tests/mail_test_helpers";

defineMailModels();
describe.current.tags("mobile");

describe("project_team_dashboard: gantt view on a phone", () => {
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
