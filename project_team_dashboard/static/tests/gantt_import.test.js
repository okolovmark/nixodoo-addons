import { beforeEach, describe, expect, test } from "@odoo/hoot";
import { press, queryAllTexts, setInputFiles, waitFor } from "@odoo/hoot-dom";
import { animationFrame, mockDate } from "@odoo/hoot-mock";
import { defineMailModels } from "@mail/../tests/mail_test_helpers";
import { contains, onRpc, patchWithCleanup } from "@web/../tests/web_test_helpers";
import { downloadFile } from "@web/core/network/download";

import { TODAY, ganttData, ganttTask, mountGantt, storedAt, useVisTimeline } from "./gantt_test_helpers";

const EMPTY = {
    errors: [],
    questions: [],
    created: [],
    updated: [],
    ignored_columns: [],
    skipped_count: 0,
    moved_count: 0,
    is_imported: false,
};
const DRILL = { row: 9, name: "Drill", project: "Oven", assignees: "Alice", start: "2026-11-09", end: "2026-11-10" };

defineMailModels();

describe.current.tags("desktop");

describe("Gantt Excel import", () => {
    useVisTimeline();

    beforeEach(() => {
        mockDate(`${TODAY} 10:00:00`, +9);
    });

    async function openDialog(values = {}) {
        const task = ganttTask(1, "Layout", { planned_date_start: storedAt(2, 9), planned_date_end: storedAt(4, 18) });
        const loads = [];
        const gantt = await mountGantt(() => {
            loads.push(true);
            return ganttData([task], { can_import: true, ...values });
        });
        await contains(".o_gantt_import_excel").click();
        await waitFor(".o_gantt_import");
        return { gantt, loads };
    }

    async function chooseFile(name = "plan.xlsx") {
        await contains(".o_gantt_import_choose").click();
        await setInputFiles([new File(["bytes"], name)]);
        // the answer to the file before stays until the new one is read
        await waitFor(`.o_gantt_import_file_name:contains(${name})`);
        await animationFrame();
        await waitFor(".o_gantt_import section, .o_gantt_import_error, .o_gantt_import_nothing");
    }

    test("only who manages a project of the chart is offered the import", async () => {
        const task = ganttTask(1, "Layout", { planned_date_start: storedAt(2, 9), planned_date_end: storedAt(4, 18) });
        await mountGantt(ganttData([task], { can_import: false }));
        expect(".o_gantt_import_excel").toHaveCount(0);
        expect(".o_gantt_export_excel").toHaveCount(1);
    });

    test("the preview shows new and changed tasks, and the import reloads the chart", async () => {
        const calls = [];
        const preview = {
            ...EMPTY,
            created: [DRILL],
            ignored_columns: ["Cost center"],
            updated: [
                { row: 7, name: "OVN-1 Layout", changes: [{ column: "End", old: "2026-11-04", new: "2026-11-06" }, { column: "Tags", old: "Beta", new: "" }] },
            ],
            moved_count: 2,
        };
        onRpc("project.project", "preview_gantt_import", ({ args }) => {
            calls.push(["preview", args]);
            return preview;
        });
        onRpc("project.project", "import_gantt_excel", ({ args }) => {
            calls.push(["import", args]);
            return { ...preview, is_imported: true };
        });
        const { loads } = await openDialog();
        expect(".o_gantt_import_confirm").not.toBeEnabled();
        await chooseFile();
        expect(".o_gantt_import_file_name").toHaveText("plan.xlsx");
        expect(queryAllTexts(".o_gantt_import_created li")).toEqual(["Drill Oven, Alice, Nov 9 – Nov 10"]);
        expect(".o_gantt_import_ignored").toHaveText("Columns that are not read: Cost center");
        expect(queryAllTexts(".o_gantt_import_updated tbody td")).toEqual([
            "OVN-1 Layout", "End", "Nov 4", "Nov 6",
            "", "Tags", "Beta", "(empty)",
        ]);
        expect(".o_gantt_import_moved").toHaveText(/2$/);
        await contains(".o_gantt_import_confirm").click();
        await animationFrame();
        expect(calls).toEqual([
            ["preview", [[7], btoa("bytes")]],
            ["import", [[7], btoa("bytes"), {}]],
        ]);
        expect(".o_gantt_import").toHaveCount(0);
        expect(".o_notification_content").toHaveText("Imported: 1 tasks created, 1 changed.");
        expect(loads).toHaveLength(2);
    });

    test("with errors there is no import, and a corrected file is read anew", async () => {
        const answers = [
            { ...EMPTY, errors: [{ row: 7, message: "Stage: “Shipping” is not known." }] },
            { ...EMPTY, created: [DRILL] },
        ];
        onRpc("project.project", "preview_gantt_import", () => answers.shift());
        await openDialog();
        await chooseFile();
        expect(queryAllTexts(".o_gantt_import_errors li")).toEqual(["Row 7: Stage: “Shipping” is not known."]);
        expect(".o_gantt_import_confirm").not.toBeEnabled();
        await chooseFile("plan 2.xlsx");
        expect(".o_gantt_import_errors").toHaveCount(0);
        expect(".o_gantt_import_confirm").toBeEnabled();
    });

    test("every question is decided before the import, which sends the choices", async () => {
        const decisions = [];
        onRpc("project.project", "preview_gantt_import", () => ({
            ...EMPTY,
            questions: [
                { id: "conflict:1:end", row: 7, kind: "conflict", task: "OVN-1 Layout", column: "End", file_value: "2026-11-06", odoo_value: "" },
                { id: "lookalike:9", row: 9, kind: "lookalike", task: "Drill", project: "Oven" },
                { id: "heading:11", row: 11, kind: "heading", task: "Alice", project: "Oven" },
            ],
        }));
        onRpc("project.project", "import_gantt_excel", ({ args }) => {
            decisions.push(args[2]);
            return { ...EMPTY, is_imported: true };
        });
        await openDialog();
        await chooseFile();
        expect(queryAllTexts(".o_gantt_import_questions legend")).toEqual([
            "Row 7: OVN-1 Layout, End: the file has Nov 6, Odoo has (empty) since the export.",
            "Row 9: Oven has an open task “Drill” already.",
            "Row 11: “Alice” has only a name and dates: a new task of Oven, or a heading?",
        ]);
        await contains("input[name='conflict:1:end'][value='file']").click();
        expect(".o_gantt_import_confirm").not.toBeEnabled();
        await contains("input[name='lookalike:9'][value='skip']").click();
        await contains("input[name='heading:11'][value='skip']").click();
        await contains(".o_gantt_import_confirm").click();
        expect(decisions).toEqual([{ "conflict:1:end": "file", "lookalike:9": "skip", "heading:11": "skip" }]);
    });

    test("a file that cannot be read says why, one that changes nothing says so", async () => {
        const answers = [{ error: "The file cannot be read." }, { ...EMPTY, skipped_count: 3 }];
        onRpc("project.project", "preview_gantt_import", () => answers.shift());
        await openDialog();
        await chooseFile("notes.txt");
        expect(".o_gantt_import_error").toHaveText("The file cannot be read.");
        await chooseFile();
        expect(".o_gantt_import_nothing").toHaveCount(1);
        expect(".o_gantt_import_confirm").not.toBeEnabled();
    });

    test("an import closed on its way tells its outcome", async () => {
        const answers = [{ ...EMPTY, is_imported: true, created: [DRILL] }, { ...EMPTY, errors: [{ row: 9, message: "No." }] }];
        onRpc("project.project", "preview_gantt_import", () => ({ ...EMPTY, created: [DRILL] }));
        let answer;
        onRpc("project.project", "import_gantt_excel", async () => {
            await answer.promise;
            return answers.shift();
        });
        const { loads } = await openDialog();
        for (const outcome of ["Imported: 1 tasks created, 0 changed.", "The file was not imported. Choose it again to see why."]) {
            answer = Promise.withResolvers();
            await chooseFile();
            await contains(".o_gantt_import_confirm").click();
            expect(".o_gantt_import_confirm").not.toBeEnabled();
            await press("Escape");
            await animationFrame();
            expect(".o_gantt_import").toHaveCount(0);
            answer.resolve();
            await waitFor(`.o_notification_content:contains(${outcome})`);
            if (answers.length) {
                await contains(".o_gantt_import_excel").click();
            }
        }
        expect(loads).toHaveLength(2);
    });

    test("an import the server refuses shows why and stays open", async () => {
        onRpc("project.project", "preview_gantt_import", () => ({ ...EMPTY, created: [DRILL] }));
        onRpc("project.project", "import_gantt_excel", () => ({ ...EMPTY, errors: [{ row: 9, message: "Changed since." }] }));
        const { loads } = await openDialog();
        await chooseFile();
        await contains(".o_gantt_import_confirm").click();
        await waitFor(".o_gantt_import_errors");
        expect(queryAllTexts(".o_gantt_import_errors li")).toEqual(["Row 9: Changed since."]);
        expect(".o_gantt_import_confirm").not.toBeEnabled();
        expect(loads).toHaveLength(1);
    });

    test("the template is downloaded", async () => {
        const names = [];
        onRpc("project.project", "get_gantt_import_template", () => ({ data: btoa("x"), filename: "Gantt_template.xlsx" }));
        patchWithCleanup(downloadFile, { _download: (_data, filename) => names.push(filename) });
        await openDialog();
        await contains(".o_gantt_import_template").click();
        expect(names).toEqual(["Gantt_template.xlsx"]);
    });
});
