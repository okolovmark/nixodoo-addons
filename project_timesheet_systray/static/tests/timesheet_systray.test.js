import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import { after, beforeEach, expect, test } from "@odoo/hoot";
import { queryAllTexts, queryFirst } from "@odoo/hoot-dom";
import { advanceTime, animationFrame, mockDate } from "@odoo/hoot-mock";
import {
    contains,
    getService,
    MockServer,
    mockService,
    mountWithCleanup,
    onRpc,
    patchWithCleanup,
    serverState,
} from "@web/../tests/web_test_helpers";

import { user } from "@web/core/user";
import { BURST_DELAY, MAX_AGE, RETRY_DELAY } from "@project_ai_driven/header_item/pushed_refresh_hook";
import { TimesheetSystray } from "@project_timesheet_systray/timesheet_systray/timesheet_systray";

defineMailModels();

const SYSTRAY_URL = "/project_timesheet_systray/systray";
const START_URL = "/project_timesheet_systray/start";
const STOP_URL = "/project_timesheet_systray/stop";
const TIMER_NOTIFICATION = "project_timesheet_systray/timer_changed";
const NO_TIMER = { available: true, running: false, timesheet: false, tasks: [], total_tasks: 0, message: "" };

function runningTimer(timesheet = {}) {
    return {
        ...NO_TIMER,
        running: true,
        timesheet: {
            id: 41,
            task_id: 7,
            task_name: "Fix the login page",
            task_key: "WEB-12",
            is_task_readable: true,
            project_id: 3,
            project_name: "WEB - Website",
            description: "Fix the login page",
            elapsed_seconds: 3725,
            ...timesheet,
        },
    };
}

function taskList(count) {
    const tasks = Array.from({ length: count }, (_value, index) => ({
        task_id: index + 1,
        task_name: `Task ${index + 1}`,
        task_key: index ? "" : "WEB-1",
        project_id: 3,
        project_name: "WEB - Website",
        stage_name: "In Progress",
        last_timelog: "",
    }));
    return { ...NO_TIMER, tasks, total_tasks: count };
}

/** Hides or shows the tab, as a switch to another tab of the browser and back. */
async function setTabVisibility(visibilityState) {
    Object.defineProperty(document, "visibilityState", { value: visibilityState, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await animationFrame();
}

/** The server's word that the user's timer changed, each a step once the tab has it. */
async function pushTimerChange(times = 1) {
    const unsubscribe = getService("bus_service").subscribe(TIMER_NOTIFICATION, () => expect.step("pushed"));
    for (let i = 0; i < times; i++) {
        MockServer.env["bus.bus"]._sendone(serverState.userId, TIMER_NOTIFICATION, {});
    }
    await expect.waitForSteps(Array(times).fill("pushed"));
    unsubscribe();
    await advanceTime(BURST_DELAY + 100);
    await animationFrame();
}

/** Mounts the item on `answer()`, each question a step. */
async function mountCountedTimelog(answer) {
    onRpc(SYSTRAY_URL, () => {
        expect.step("asked");
        return answer();
    });
    await mountWithCleanup(TimesheetSystray);
    await expect.waitForSteps(["asked"]);
    await animationFrame();
}

async function openTimelog() {
    await mountWithCleanup(TimesheetSystray);
    await animationFrame();
    await contains(".o_timesheet_systray").click();
}

beforeEach(() => {
    mockService("notification", { add: (message, options) => expect.step(`${options.type}: ${message}`) });
    after(() => delete document.visibilityState);
});

test("its routes get the companies the tab works in", async () => {
    serverState.companies = [
        { id: 1, name: "First", sequence: 1, parent_id: false, child_ids: [] },
        { id: 3, name: "Third", sequence: 2, parent_id: false, child_ids: [] },
    ];
    patchWithCleanup(user.activeCompanies, serverState.companies.slice().reverse());
    onRpc(SYSTRAY_URL, async (request) => {
        const { params } = await request.json();
        expect.step(`companies ${JSON.stringify(params.company_ids)}`);
        return NO_TIMER;
    });

    await mountWithCleanup(TimesheetSystray);

    await expect.waitForSteps(["companies [3,1]"]);
});

test("a user without Timesheets rights gets no item", async () => {
    onRpc(SYSTRAY_URL, () => ({ ...NO_TIMER, available: false }));

    await mountWithCleanup(TimesheetSystray);
    await animationFrame();

    expect(".o_timesheet_systray").toHaveCount(0);
});

test("a running timer counts its time on the item and in its panel", async () => {
    onRpc(SYSTRAY_URL, () => runningTimer());

    await openTimelog();

    expect(".o_timesheet_systray_timer").toHaveText("01:02:05");
    expect(".o_timesheet_systray_menu .badge.text-bg-success").toHaveText("01:02:05");
    await advanceTime(2000);
    expect(".o_timesheet_systray_timer").toHaveText("01:02:07");
    expect(".o_timesheet_systray_running_line button[name=open_task] .o_timesheet_systray_task_key").toHaveText("WEB-12");
    expect(".o_timesheet_systray_running_line button[name=open_task] strong").toHaveText("Fix the login page");
    expect(".o_timesheet_systray_running_line .text-muted.small").toHaveText("WEB - Website");
});

test("Stop ends the running line and shows the task list", async () => {
    let running = true;
    onRpc(SYSTRAY_URL, () => (running ? runningTimer() : taskList(1)));
    onRpc(STOP_URL, async (request) => {
        const { params } = await request.json();
        expect.step(`stop ${params.timesheet_id}`);
        running = false;
        return taskList(1);
    });
    await openTimelog();

    await contains(".o_timesheet_systray_menu button[name=stop]").click();

    await expect.waitForSteps(["stop 41"]);
    await animationFrame();
    expect(".o_timesheet_systray_timer").toHaveCount(0);
    expect(".o_timesheet_systray_task").toHaveCount(1);
});

test("a timer on a project with no task shows the project and the line's description, with no task to open", async () => {
    onRpc(SYSTRAY_URL, () =>
        runningTimer({ task_id: false, task_name: false, task_key: "", description: "Release review" })
    );

    await openTimelog();

    expect(".o_timesheet_systray_running_line button[name=open_task]").toHaveCount(0);
    expect(queryAllTexts(".o_timesheet_systray_running_line strong, .o_timesheet_systray_running_line .small")).toEqual([
        "WEB - Website",
        "Release review",
    ]);
});

test("a running task the user cannot read shows its name as plain text", async () => {
    onRpc(SYSTRAY_URL, () => runningTimer({ is_task_readable: false }));

    await openTimelog();

    expect(".o_timesheet_systray_running_line button[name=open_task]").toHaveCount(0);
    expect(".o_timesheet_systray_task_name .o_timesheet_systray_task_key").toHaveText("WEB-12");
    expect(".o_timesheet_systray_task_name strong").toHaveText("Fix the login page");
});

test("the task's name opens it and closes the panel", async () => {
    onRpc(SYSTRAY_URL, () => runningTimer());
    mockService("action", {
        doAction(action) {
            expect.step(`open ${action.res_model} ${action.res_id}`);
        },
    });
    await openTimelog();

    await contains(".o_timesheet_systray_running_line button[name=open_task]").click();

    await expect.waitForSteps(["open project.task 7"]);
    expect(".o_timesheet_systray_menu").toHaveCount(0);
});

test("Start timer starts one on the task and shows it running", async () => {
    onRpc(SYSTRAY_URL, () => taskList(2));
    onRpc(START_URL, async (request) => {
        const { params } = await request.json();
        expect.step(`start ${params.task_id}`);
        return runningTimer({ task_id: params.task_id, task_name: "Task 2", task_key: "", elapsed_seconds: 0 });
    });
    await openTimelog();

    await contains(".o_timesheet_systray_task:eq(1) button[name=start]").click();

    await expect.waitForSteps(["start 2"]);
    expect(".o_timesheet_systray_timer").toHaveText("00:00:00");
    expect(".o_timesheet_systray_running_line button[name=open_task]").toHaveText("Task 2");
});

test("a refused start keeps the task list and says why", async () => {
    onRpc(SYSTRAY_URL, () => taskList(1));
    onRpc(START_URL, () => ({ error: "No employee linked to your user" }));
    await openTimelog();

    await contains(".o_timesheet_systray_task button[name=start]").click();

    await expect.waitForSteps(["warning: No employee linked to your user"]);
    expect(".o_timesheet_systray_task").toHaveCount(1);
    expect(".o_timesheet_systray_timer").toHaveCount(0);
});

test("five tasks show at a time, Show more loads the rest", async () => {
    onRpc(SYSTRAY_URL, async (request) => {
        const { params } = await request.json();
        expect.step(`limit ${params.limit ?? "default"}`);
        return params.limit === 0 ? taskList(7) : { ...taskList(5), total_tasks: 7 };
    });
    await openTimelog();
    await expect.waitForSteps(["limit default", "limit default"]);
    expect(".o_timesheet_systray_task").toHaveCount(5);
    expect(queryAllTexts(".o_timesheet_systray_task .o_timesheet_systray_task_key")).toEqual(["WEB-1"]);
    expect(queryAllTexts(".o_timesheet_systray_task button[name=open_task] strong")).toEqual([
        "Task 1",
        "Task 2",
        "Task 3",
        "Task 4",
        "Task 5",
    ]);
    expect(queryAllTexts(".o_timesheet_systray_task:eq(0) .text-muted span")).toEqual([
        "WEB - Website",
        "·",
        "In Progress",
    ]);

    await contains(".o_timesheet_systray_menu button[name=show_more]").click();

    await expect.waitForSteps(["limit 0"]);
    expect(".o_timesheet_systray_task").toHaveCount(7);
    expect(".o_timesheet_systray_menu button[name=show_more]").toHaveCount(0);
});

test("with no task in progress the panel says so", async () => {
    onRpc(SYSTRAY_URL, () => ({ ...NO_TIMER, message: "No tasks in progress" }));

    await openTimelog();

    expect(queryFirst(".o_timesheet_systray_menu")).toHaveText("No tasks in progress");
});

test("an open tab asks nothing on a clock", async () => {
    await mountCountedTimelog(() => runningTimer());

    await advanceTime(6 * MAX_AGE);

    expect.verifySteps([]);
});

test("a pushed change shows at once, a burst of them on one question", async () => {
    let answer = taskList(1);
    await mountCountedTimelog(() => answer);
    expect(".o_timesheet_systray_timer").toHaveCount(0);

    answer = runningTimer();
    await pushTimerChange(3);

    expect.verifySteps(["asked"]);
    expect(".o_timesheet_systray_timer").toHaveCount(1);
});

test("a hidden tab asks once it is shown, and only if something changed", async () => {
    let answer = taskList(1);
    await mountCountedTimelog(() => answer);

    await setTabVisibility("hidden");
    answer = runningTimer();
    await pushTimerChange();
    await advanceTime(RETRY_DELAY * 2);
    expect.verifySteps([]);
    expect(".o_timesheet_systray_timer").toHaveCount(0);

    await setTabVisibility("visible");
    expect.verifySteps(["asked"]);
    expect(".o_timesheet_systray_timer").toHaveCount(1);

    await setTabVisibility("hidden");
    await setTabVisibility("visible");
    expect.verifySteps([]);
});

test("a tab shown after a long time asks, pushed or not", async () => {
    await mountCountedTimelog(() => runningTimer());
    await setTabVisibility("hidden");
    await advanceTime(MAX_AGE + 1000);
    expect.verifySteps([]);

    await setTabVisibility("visible");

    expect.verifySteps(["asked"]);
});

test("a change pushed while the panel is open waits until it closes", async () => {
    await mountCountedTimelog(() => taskList(1));
    await contains(".o_timesheet_systray").click();
    expect.verifySteps(["asked"]);

    await pushTimerChange();
    expect.verifySteps([]);

    await contains(".o_timesheet_systray").click();
    await animationFrame();
    expect(".o_timesheet_systray_menu").toHaveCount(0);
    expect.verifySteps(["asked"]);
});

test("a question the server did not answer keeps what is shown and is asked again after a minute", async () => {
    let isDown = false;
    let answer = runningTimer();
    await mountCountedTimelog(() => {
        if (isDown) {
            throw new Error("The server is down");
        }
        return answer;
    });
    isDown = true;
    answer = taskList(1);
    await pushTimerChange();
    expect.verifySteps(["asked"]);
    expect(".o_timesheet_systray_timer").toHaveCount(1);

    isDown = false;
    await advanceTime(RETRY_DELAY + 100);
    await animationFrame();

    expect.verifySteps(["asked"]);
    expect(".o_timesheet_systray_timer").toHaveCount(0);
    await advanceTime(RETRY_DELAY * 3);
    expect.verifySteps([]);
});

test("a slow answer never takes the place of a later one", async () => {
    const answers = [taskList(1)];
    await mountCountedTimelog(() => answers.shift());
    const slowAnswer = Promise.withResolvers();
    answers.push(slowAnswer.promise, runningTimer());

    await pushTimerChange();
    expect.verifySteps(["asked"]);
    await pushTimerChange();
    expect.verifySteps(["asked"]);
    expect(".o_timesheet_systray_timer").toHaveCount(1);

    slowAnswer.resolve(taskList(1));
    await animationFrame();
    await animationFrame();
    expect(".o_timesheet_systray_timer").toHaveCount(1);
});

test("a user without Timesheets rights is asked about once", async () => {
    await mountCountedTimelog(() => ({ ...NO_TIMER, available: false }));

    await setTabVisibility("hidden");
    await advanceTime(MAX_AGE + 1000);
    await setTabVisibility("visible");

    expect.verifySteps([]);
});

test("the timer follows the clock where the browser slowed the tab's ticks", async () => {
    mockDate("2026-03-02 10:00:00");
    await mountCountedTimelog(() => runningTimer());
    expect(".o_timesheet_systray_timer").toHaveText("01:02:05");

    mockDate("2026-03-02 10:30:00");
    await advanceTime(1000);
    await animationFrame();

    expect(".o_timesheet_systray_timer").toHaveText(/^01:32:0[56]$/);
});

test("a tick a little before its second counts that second", async () => {
    mockDate("2026-03-02 10:00:00");
    await mountCountedTimelog(() => runningTimer());

    // The tick comes 1.9 seconds after the load.
    mockDate("2026-03-02 10:00:00.900");
    await advanceTime(1000);
    await animationFrame();

    expect(".o_timesheet_systray_timer").toHaveText("01:02:07");
});
