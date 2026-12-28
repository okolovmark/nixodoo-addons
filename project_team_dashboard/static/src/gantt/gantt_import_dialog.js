import { Component, proxy, signal, t, useProps } from "@odoo/owl";
import { Dialog } from "@web/core/dialog/dialog";
import { deserializeDate, toLocaleDateString } from "@web/core/l10n/dates";
import { _t } from "@web/core/l10n/translation";
import { useService } from "@web/core/utils/hooks";
import { getDataURLFromFile } from "@web/core/utils/urls";

import { downloadExcel } from "./gantt_excel_export";

/**
 * Imports an Excel file laid out as the Gantt export: choose the file, read what it would change, decide
 * the questions, import. The server reads the file again on the import; nothing is kept in between.
 */
export class GanttImportDialog extends Component {
    static template = "project_team_dashboard.GanttImportDialog";
    static components = { Dialog };
    props = useProps({
        projectIds: t.array(t.number()),
        // imports and tells the outcome; outside the dialog, which can be closed meanwhile
        importFile: t.function(),
        close: t.function(),
    });
    fileInputRef = signal.ref();

    setup() {
        this.orm = useService("orm");
        this.state = proxy({ fileName: "", error: "", preview: null, decisions: {}, isBusy: false });
        this.fileContent = "";
        const newTaskChoices = [
            { key: "skip", label: _t("Skip the row") },
            { key: "create", label: _t("Create the task") },
        ];
        this.choices = {
            conflict: [
                { key: "file", label: _t("Take the file's") },
                { key: "odoo", label: _t("Keep Odoo's") },
            ],
            lookalike: newTaskChoices,
            heading: newTaskChoices,
        };
    }

    get changeCount() {
        const { created, updated, questions } = this.state.preview;
        return created.length + updated.length + questions.length;
    }

    get canImport() {
        const preview = this.state.preview;
        return Boolean(
            preview &&
                !this.state.isBusy &&
                !preview.errors.length &&
                this.changeCount &&
                preview.questions.every((question) => this.state.decisions[question.id])
        );
    }

    /** A day comes in ISO form: shown as the chart shows it. */
    valueText(value) {
        if (!value) {
            return _t("(empty)");
        }
        return /^\d{4}-\d{2}-\d{2}$/.test(value) ? toLocaleDateString(deserializeDate(value)) : value;
    }

    createdText(created) {
        const days = [created.start, created.end].filter(Boolean).map((day) => this.valueText(day));
        return [created.project, created.assignees, days.join(" – ")].filter(Boolean).join(", ");
    }

    questionText(question) {
        if (question.kind === "heading") {
            return _t("“%(task)s” has only a name and dates: a new task of %(project)s, or a heading?", question);
        }
        if (question.kind === "lookalike") {
            return _t("%(project)s has an open task “%(task)s” already.", question);
        }
        return _t("%(task)s, %(column)s: the file has %(file)s, Odoo has %(odoo)s since the export.", {
            task: question.task,
            column: question.column,
            file: this.valueText(question.file_value),
            odoo: this.valueText(question.odoo_value),
        });
    }

    async downloadTemplate() {
        downloadExcel(await this.orm.call("project.project", "get_gantt_import_template", []));
    }

    async onFileChange(ev) {
        const [file] = ev.target.files;
        // the same file, corrected, can be chosen again
        ev.target.value = "";
        if (!file || this.state.isBusy) {
            return;
        }
        Object.assign(this.state, { fileName: file.name, decisions: {}, preview: null });
        await this.run(async () => {
            this.fileContent = (await getDataURLFromFile(file)).split(",")[1] || "";
            return this.orm.call("project.project", "preview_gantt_import", [this.props.projectIds, this.fileContent]);
        });
    }

    async import() {
        if (!this.canImport) {
            return;
        }
        const result = await this.run(() => this.props.importFile(this.fileContent, { ...this.state.decisions }));
        if (result?.is_imported) {
            this.props.close();
        }
    }

    /** Shows the server's answer: what the file changes, or why it cannot be read. */
    async run(call) {
        Object.assign(this.state, { isBusy: true, error: "" });
        try {
            const result = await call();
            Object.assign(this.state, { error: result.error || "", preview: result.error ? null : result });
            return result;
        } finally {
            this.state.isBusy = false;
        }
    }
}
