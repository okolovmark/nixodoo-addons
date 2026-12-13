import { describe, expect, queryAll, queryOne, resize, test } from "@odoo/hoot";
import { contains } from "@web/../tests/web_test_helpers";
import {
    departmentCall,
    managerCall,
    mountDashboard,
    projectCall,
    serveDashboard,
    serveDirectory,
    startWeeksOnMonday,
} from "@project_team_dashboard/../tests/team_dashboard_fixtures";
import { defineMailModels } from "@mail/../tests/mail_test_helpers";

defineMailModels();
describe.current.tags("mobile");

describe("project_team_dashboard: team dashboard on a phone", () => {
    startWeeksOnMonday();

    test("the toolbar, the filters and the cards fit the screen width", async () => {
        serveDirectory();
        serveDashboard();
        await mountDashboard();
        expect.verifySteps([projectCall()]);
        expect(".o_team_dashboard_member").toHaveCount(2);
        expect(".o_team_dashboard_project_picker input").toBeVisible();
        expect(".o_team_dashboard_open_backlog span").not.toBeVisible();
        const screenRight = queryOne(".o_team_dashboard").getBoundingClientRect().right;
        const overflowing = queryAll(".o_team_dashboard *")
            .filter((element) => element.getBoundingClientRect().right > screenRight + 1)
            .map((element) => element.className);
        expect(overflowing).toEqual([]);
    });

    test("on a 360 px phone the filters of every mode fit the screen width", async () => {
        await resize({ width: 360 });
        serveDirectory();
        serveDashboard();
        await mountDashboard();
        expect(queryOne(".o_team_dashboard").getBoundingClientRect().width).toBe(360);
        for (const [mode, call] of [
            ["project", projectCall()],
            ["manager", managerCall()],
            ["department", departmentCall()],
        ]) {
            if (mode !== "project") {
                await contains(`button[data-mode=${mode}]`).click();
            }
            expect.verifySteps([call]);
            expect(`.o_team_dashboard_${mode}_picker input`).toBeVisible();
            const filters = queryOne(".o_team_dashboard_filters");
            expect(filters.scrollWidth).toBe(filters.clientWidth, { message: `${mode}: no sideways scroll` });
            const filtersRight = filters.getBoundingClientRect().right;
            const overflowing = queryAll(".o_team_dashboard_filters *")
                .filter((element) => element.getBoundingClientRect().right > filtersRight + 1)
                .map((element) => element.className);
            expect(overflowing).toEqual([], { message: mode });
        }
    });
});
