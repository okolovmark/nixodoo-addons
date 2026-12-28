import { beforeEach, describe, expect, test } from "@odoo/hoot";
import { mockDate } from "@odoo/hoot-mock";
import { defineMailModels } from "@mail/../tests/mail_test_helpers";

import { filterTasksByFacets, searchedAssignees } from "@project_team_dashboard/gantt/gantt_model";
import { TODAY, ganttData, ganttTask, mountGantt, storedAt, useVisTimeline } from "./gantt_test_helpers";

const ALICE = { id: 5, name: "Alice Reyes" };
const BOB = { id: 6, name: "Bob Tan" };
const CAROL = { id: 7, name: "Carol Lim" };

function facet(field, value) {
    return { field, fieldLabel: field, value };
}

function searchTask(id, name, users, values) {
    return ganttTask(id, name, {
        user_list: users,
        user_names: users.map((user) => user.name).join(", "),
        ...values,
    });
}

function plannedTask(id, name, users, firstDay, lastDay, values) {
    return searchTask(id, name, users, {
        planned_date_start: storedAt(firstDay, 9),
        planned_date_end: storedAt(lastDay, 18),
        ...values,
    });
}

function projectTasks() {
    const parent = plannedTask(21, "Layout", [BOB], 2, 10, { child_ids: [22, 23] });
    const subtaskOf = { parent_id: parent.id, parent_label: parent.key };
    return {
        parent,
        wiring: plannedTask(22, "Layout wiring", [ALICE], 3, 5, subtaskOf),
        review: plannedTask(23, "Review copy", [BOB], 5, 8, subtaskOf),
        billing: plannedTask(24, "Billing for Carol", [BOB, CAROL], 4, 6, { task_type: "bug" }),
        golive: plannedTask(25, "Go live", [CAROL], 6, 9, { task_type: "milestone" }),
    };
}

function ids(records) {
    return records.map((record) => record.id);
}

defineMailModels();

describe.current.tags("desktop");

beforeEach(() => {
    mockDate(`${TODAY} 10:00:00`, +9);
});

describe("Gantt search keeps the matching tasks", () => {
    function searched(facets, tasks = Object.values(projectTasks())) {
        return ids(filterTasksByFacets(tasks, facets));
    }

    test("an Assignee search keeps a sub-task without its parent and sibling", () => {
        expect(searched([facet("user_names", ALICE.name.toUpperCase())])).toEqual([22]);
    });

    test("Key and Type match the whole value, the other fields any part, in any case", () => {
        expect(searched([facet("key", "task-22")])).toEqual([22]);
        expect(searched([facet("key", "TASK-2")])).toEqual([]);
        expect(searched([facet("task_type", "BUG")])).toEqual([24]);
        expect(searched([facet("task_type", "mile")])).toEqual([]);
        expect(searched([facet("name", "LAYOUT")])).toEqual([21, 22]);
        expect(searched([facet("stage_name", "acklo")])).toEqual([21, 22, 23, 24, 25]);
    });

    test("two searches keep the tasks matching both, in the given order", () => {
        const facets = [facet("user_names", BOB.name), facet("name", "r")];
        expect(searched(facets, Object.values(projectTasks()).reverse())).toEqual([24, 23]);
    });

    test("no search keeps every task, a search nothing matches none", () => {
        expect(searched([])).toEqual([21, 22, 23, 24, 25]);
        expect(searched([facet("name", "nothing like it")])).toEqual([]);
    });
});

describe("Gantt search draws a task under its searched assignees", () => {
    test("one Assignee search keeps only that person", () => {
        const { billing } = projectTasks();
        expect(searchedAssignees(billing, [facet("user_names", CAROL.name)])).toEqual([CAROL]);
    });

    test("an Assignee search takes any part of a name, in any case", () => {
        const { billing } = projectTasks();
        expect(searchedAssignees(billing, [facet("user_names", "TAN")])).toEqual([BOB]);
    });

    test("two Assignee searches keep each person searched", () => {
        const release = searchTask(30, "Release", [ALICE, BOB, CAROL]);
        const facets = [facet("user_names", ALICE.name), facet("user_names", CAROL.name)];
        expect(searchedAssignees(release, facets)).toEqual([ALICE, CAROL]);
    });

    test("without an Assignee search every assignee is kept", () => {
        const { billing } = projectTasks();
        expect(searchedAssignees(billing, [])).toEqual([BOB, CAROL]);
        // a Task search is not read as a name, even one an assignee's name holds
        expect(searchedAssignees(billing, [facet("name", "carol")])).toEqual([BOB, CAROL]);
    });

    test("an Assignee search no single name matches keeps every assignee", () => {
        const { billing } = projectTasks();
        expect(searchedAssignees(billing, [facet("user_names", billing.user_names)])).toEqual([BOB, CAROL]);
    });
});

describe("Gantt search on the drawn chart", () => {
    useVisTimeline();

    /** [row id, level, ids of the rows nested in it], in display order. */
    function drawnRows(gantt) {
        return gantt.groupsDataSet
            .get({ order: "order" })
            .map((group) => [group.id, group.treeLevel || 0, group.nestedGroups || []]);
    }

    test("grouped by task, a sub-task matching alone is drawn at the top naming its parent", async () => {
        const someday = searchTask(26, "Someday", [ALICE]);
        const data = ganttData(Object.values(projectTasks()), { unscheduled: [someday] });
        const gantt = await mountGantt(data, { facets: [facet("user_names", ALICE.name)] });
        expect(drawnRows(gantt)).toEqual([
            ["t_22", 0, []],
            ["unscheduled", 0, ["us_26"]],
            ["us_26", 1, []],
        ]);
        expect(".o_gantt_outside_parent").toHaveText("↳ sub-task of TASK-21");
    });

    test("grouped by task, a match under a matching parent stays nested, its sibling hidden", async () => {
        const gantt = await mountGantt(ganttData(Object.values(projectTasks())), { facets: [facet("name", "layout")] });
        expect(drawnRows(gantt)).toEqual([
            ["t_21", 0, ["t_22"]],
            ["t_22", 1, []],
        ]);
    });

    test("without a search every task is drawn, sub-tasks under their parent", async () => {
        const gantt = await mountGantt(ganttData(Object.values(projectTasks())));
        expect(drawnRows(gantt)).toEqual([
            ["t_21", 0, ["t_22", "t_23"]],
            ["t_22", 1, []],
            ["t_23", 1, []],
            ["t_24", 0, []],
            ["t_25", 0, []],
        ]);
    });

    test("a search no task matches shows the no-match state", async () => {
        await mountGantt(ganttData(Object.values(projectTasks())), { facets: [facet("name", "nothing like it")] });
        expect(".o_gantt_empty_state").toHaveText("No task matches the search.");
        expect(".o_gantt_timeline .vis-timeline").toHaveCount(0);
    });

    test("grouped by user, an Assignee search draws only that person's group", async () => {
        const gantt = await mountGantt(ganttData(Object.values(projectTasks())), {
            groupBy: "user",
            facets: [facet("user_names", CAROL.name)],
        });
        expect(drawnRows(gantt)).toEqual([
            ["user_7", 0, ["ut_7_24", "ut_7_25"]],
            ["ut_7_24", 1, []],
            ["ut_7_25", 1, []],
        ]);
    });

    test("grouped by user, another search draws a shared task under each of its users", async () => {
        const gantt = await mountGantt(ganttData(Object.values(projectTasks())), {
            groupBy: "user",
            facets: [facet("name", "carol")],
        });
        expect(drawnRows(gantt)).toEqual([
            ["user_6", 0, ["ut_6_24"]],
            ["ut_6_24", 1, []],
            ["user_7", 0, ["ut_7_24"]],
            ["ut_7_24", 1, []],
        ]);
    });

    test("a search keeps each stage's colour and lists only the stages it drew", async () => {
        const { wiring, billing, golive } = projectTasks();
        const review = { stage_id: 4, stage_name: "Review", stage_sequence: 2 };
        const tasks = [wiring, { ...billing, ...review }, golive];
        const gantt = await mountGantt(ganttData(tasks));
        const [backlogColor, reviewColor] = gantt.state.stageLegend;
        expect([backlogColor.name, reviewColor.name]).toEqual(["Backlog", "Review"]);
        gantt.addFacet(facet("task_type", "bug"));
        expect(gantt.state.stageLegend).toEqual([reviewColor]);
        expect(gantt.itemsDataSet.get("t_24").style).toInclude(reviewColor.solid);
    });

    test("after drawing a search the dashboard holds the loaded data and tasks, unchanged", async () => {
        const gantt = await mountGantt(ganttData(Object.values(projectTasks())), { groupBy: "user" });
        const loadedData = gantt.state.data;
        const loadedTasks = [...loadedData.tasks];
        gantt.addFacet(facet("user_names", CAROL.name));
        expect(gantt.state.data).toBe(loadedData);
        expect(loadedData.tasks.every((task, index) => task === loadedTasks[index])).toBe(true);
        // no assignee is taken off a task
        expect(gantt.taskById(24).user_list).toEqual([BOB, CAROL]);
        expect(ids(gantt.state.shownTasks)).toEqual([24, 25]);
    });

    test("the export lists the rows the search drew", async () => {
        const gantt = await mountGantt(ganttData(Object.values(projectTasks())), {
            groupBy: "user",
            facets: [facet("user_names", CAROL.name)],
        });
        expect(gantt.excelExportRows().map((row) => [row.kind, row.task_id, row.label])).toEqual([
            ["group", false, CAROL.name],
            ["task", 24, "Billing for Carol"],
            ["task", 25, "Go live"],
        ]);
    });
});
