import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import { expect, test } from "@odoo/hoot";
import { mockService, mountWithCleanup, onRpc } from "@web/../tests/web_test_helpers";

import { TimesheetSystray } from "@project_timesheet_systray/timesheet_systray/timesheet_systray";

defineMailModels();

test("its routes get the companies the tab works in", async () => {
    mockService("company", {
        get activeCompanyIds() {
            return [3, 1];
        },
    });
    onRpc("/project_timesheet_systray/systray", async (request) => {
        const { params } = await request.json();
        expect.step(`companies ${JSON.stringify(params.company_ids)}`);
        return { available: true, running: false, timesheet: false, tasks: [], total_tasks: 0 };
    });

    await mountWithCleanup(TimesheetSystray);

    expect.verifySteps(["companies [3,1]"]);
});
