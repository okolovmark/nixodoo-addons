/** @odoo-module **/

import { startServer } from "@bus/../tests/helpers/mock_python_environment";
import { registry } from "@web/core/registry";
import { makeTestEnv } from "@web/../tests/helpers/mock_env";
import { makeFakeNotificationService, makeFakeRPCService } from "@web/../tests/helpers/mock_services";
import { getFixture, mount } from "@web/../tests/helpers/utils";
import { TimesheetSystray } from "@project_timesheet_systray/timesheet_systray/timesheet_systray";

// The bus test helpers fetch model definitions when the run begins; a run of these tests alone ends
// before that request does, and leaving the page aborts it: a global failure.
QUnit.module("project_timesheet_systray", { before: () => startServer() }, () => {
    QUnit.module("TimesheetSystray");

    QUnit.test("its routes get the companies the tab works in", async (assert) => {
        const serviceRegistry = registry.category("services");
        serviceRegistry.add("company", { start: () => ({ activeCompanyIds: [3, 1] }) }, { force: true });
        serviceRegistry.add("action", { start: () => ({ doAction: () => {} }) }, { force: true });
        serviceRegistry.add("notification", makeFakeNotificationService(), { force: true });
        // Forced: startServer() has registered the mock server's rpc for this test already.
        serviceRegistry.add(
            "rpc",
            makeFakeRPCService(async (route, params) => {
                assert.step(`${route} ${JSON.stringify(params.company_ids)}`);
                return { available: true, running: false, timesheet: false, tasks: [], total_tasks: 0 };
            }),
            { force: true }
        );

        await mount(TimesheetSystray, getFixture(), { env: await makeTestEnv() });

        assert.verifySteps(["/project_timesheet_systray/systray [3,1]"]);
    });
});
