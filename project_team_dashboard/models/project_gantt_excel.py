import bisect
import io
import re
from datetime import date, timedelta
from itertools import groupby, pairwise

import xlsxwriter

from odoo import api, fields, models

from .res_users import GANTT_COLUMN_KEYS

GANTT_EXCEL_TASK_COLUMN_KEYS = ("key", "task", "project", "parent")
GANTT_EXCEL_CHART_COLUMN_KEYS = ("priority",) + GANTT_COLUMN_KEYS
GANTT_EXCEL_BASELINE_COLUMN_KEYS = ("baseline_start", "baseline_end")
GANTT_EXCEL_COLUMN_WIDTHS = {
    "key": 12,
    "task": 35,
    "project": 18,
    "parent": 12,
    "priority": 10,
    "assignees": 18,
    "start": 11,
    "end": 11,
    "planned_hours": 10,
    "spent_hours": 9,
    "progress": 9,
    "stage": 14,
    "size": 7,
    "task_type": 14,
    "tags": 18,
    "baseline_start": 11,
    "baseline_end": 11,
}
GANTT_EXCEL_CHART_CELL_FORMATS = {
    "start": {"num_format": "dd mmm yy"},
    "end": {"num_format": "dd mmm yy"},
    "planned_hours": {"num_format": "0.0"},
    "spent_hours": {"num_format": "0.0"},
    "progress": {"num_format": "0%", "align": "center"},
}
GANTT_EXCEL_TEXT_CELL_FORMAT = {"text_wrap": True}
GANTT_EXCEL_MAX_COLUMNS = 16384
GANTT_EXCEL_MAX_ROWS = 50000
GANTT_EXCEL_MAX_INDENT = 15
GANTT_EXCEL_ROW_KINDS = ("group", "task", "history", "unscheduled")
GANTT_EXCEL_DAY_KEYS = ("start_day", "end_day", "baseline_start", "baseline_end")
# Excel's date cells start at 1900-01-01; a day spare either side
GANTT_EXCEL_DAY_RANGE = (date(1900, 1, 2), date(9999, 12, 30))
GANTT_EXCEL_SCALE_WIDTHS = {"day": 3, "week": 4, "month": 5}
GANTT_EXCEL_INDENT_WIDTH = 2
GANTT_EXCEL_MAX_ID = 2**31 - 1
GANTT_EXCEL_BAR_COLOR = "#aab7b8"
GANTT_EXCEL_OVERDUE_COLOR = "#c0392b"
GANTT_EXCEL_BASELINE_COLOR = "#adb5bd"
GANTT_EXCEL_TODAY_COLOR = "#FDEBD0"
GANTT_EXCEL_HEADER_COLOR = "#F0F0F0"
GANTT_EXCEL_NUMBER_COLUMN_KEYS = ("planned_hours", "spent_hours", "progress")
# The hidden sheet that keeps what the export wrote: an import tells by it what a person changed.
GANTT_EXCEL_SOURCE_SHEET = "gantt_source"
GANTT_EXCEL_HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")


class ProjectGanttExcel(models.AbstractModel):
    """Checks a Gantt export's rows and options, reads their tasks and writes them to an Excel worksheet."""

    _name = "project.gantt.excel"
    _description = "Gantt Excel Export"

    def _reload_message(self):
        return self.env._("The Gantt export received data it cannot read. Reload the page and export again.")

    def _input_error(self, rows, options):
        """Return the message refusing `rows` and `options`, or False."""
        if not isinstance(rows, list) or not isinstance(options, dict):
            return self._reload_message()
        return (
            self._rows_error(rows)
            or self._legend_error(options.get("stage_legend") or [])
            or self._scale_error(options.get("scale"))
            or self._chart_columns_error(options.get("chart_columns"))
            or self._columns_error(
                rows, options.get("columns"), options["chart_columns"], bool(options.get("show_baseline"))
            )
        )

    def _rows_error(self, rows):
        if len(rows) > GANTT_EXCEL_MAX_ROWS:
            return self.env._(
                "The Gantt chart has %(rows)s rows, more than the %(limit)s rows one export holds. "
                "Filter the Gantt chart down to fewer tasks and export again.",
                rows=len(rows),
                limit=GANTT_EXCEL_MAX_ROWS,
            )
        for index, row in enumerate(rows, start=1):
            invalid_keys = self._row_invalid_keys(row)
            if invalid_keys:
                return self.env._(
                    "Row %(row)s of the Gantt export cannot be read (%(keys)s). Reload the page and export again.",
                    row=index,
                    keys=", ".join(invalid_keys),
                )
        return False

    def _row_invalid_keys(self, row):
        if not isinstance(row, dict):
            return ["row"]
        level = row.get("level")
        task_id = row.get("task_id")
        checks = {
            "kind": row.get("kind") in GANTT_EXCEL_ROW_KINDS,
            "level": not level or (type(level) is int and level > 0),
            "task_id": row.get("kind") == "group" or (type(task_id) is int and 0 < task_id <= GANTT_EXCEL_MAX_ID),
            "label": self._is_text(row.get("label")),
            **{key: self._is_row_day(row.get(key)) for key in GANTT_EXCEL_DAY_KEYS},
        }
        return [key for key, is_valid in checks.items() if not is_valid]

    def _is_text(self, value):
        return not value or isinstance(value, str)

    def _is_iso_day(self, value):
        if not isinstance(value, str):
            return False
        try:
            date.fromisoformat(value)
        except ValueError:
            return False
        return True

    def _is_row_day(self, value):
        if not value:
            return True
        if not self._is_iso_day(value):
            return False
        return GANTT_EXCEL_DAY_RANGE[0] <= date.fromisoformat(value) <= GANTT_EXCEL_DAY_RANGE[1]

    def _legend_error(self, stage_legend):
        is_legend = isinstance(stage_legend, list) and all(
            isinstance(stage, dict) and self._is_text(stage.get("name")) for stage in stage_legend
        )
        if is_legend:
            return False
        return self.env._("The stage legend of the Gantt export cannot be read. Reload the page and export again.")

    def _scale_error(self, scale):
        if isinstance(scale, str) and scale in GANTT_EXCEL_SCALE_WIDTHS:
            return False
        return self._reload_message()

    def _chart_columns_error(self, chart_columns):
        is_known = isinstance(chart_columns, list) and all(
            key in GANTT_EXCEL_CHART_COLUMN_KEYS for key in chart_columns
        )
        if is_known and len(set(chart_columns)) == len(chart_columns):
            return False
        return self._reload_message()

    def _columns_error(self, rows, columns, chart_column_keys, show_baseline):
        if not isinstance(columns, list):
            return self._reload_message()
        column_limit = self._time_column_limit(chart_column_keys, show_baseline)
        if len(columns) > column_limit:
            return self.env._(
                "The exported tasks need more columns at this scale than the %(limit)s time columns an Excel sheet "
                "has room for. Choose Week or Month, or filter the Gantt chart down to fewer tasks, and export again.",
                limit=column_limit,
            )
        if not all(self._is_column(column) for column in columns):
            return self._reload_message()
        column_starts = self._column_starts(columns)
        is_ascending = all(start < next_start for start, next_start in pairwise(column_starts))
        first_row_day = self._first_row_day(rows, show_baseline)
        if not is_ascending or (first_row_day and (not column_starts or first_row_day < column_starts[0])):
            return self._reload_message()
        return False

    def _is_column(self, column):
        """Column starts only bucket the row days, so any ISO day will do, unlike the row days Excel holds."""
        return (
            isinstance(column, dict)
            and self._is_iso_day(column.get("start_day"))
            and all(isinstance(column.get(key), str) for key in ("label", "group"))
        )

    def _first_row_day(self, rows, show_baseline):
        day_keys = GANTT_EXCEL_DAY_KEYS if show_baseline else GANTT_EXCEL_DAY_KEYS[:2]
        return min((date.fromisoformat(row[key]) for row in rows for key in day_keys if row.get(key)), default=None)

    def _fixed_column_keys(self, chart_column_keys, show_baseline):
        """The columns left of the time columns: Key and Task, the chart's own and the baseline's."""
        baseline_keys = GANTT_EXCEL_BASELINE_COLUMN_KEYS if show_baseline else ()
        return (*GANTT_EXCEL_TASK_COLUMN_KEYS, *chart_column_keys, *baseline_keys)

    def _column_titles(self):
        return {
            "key": self.env._("Key"),
            "task": self.env._("Task"),
            "project": self.env._("Project"),
            "parent": self.env._("Parent"),
            "priority": self.env._("Priority"),
            "assignees": self.env._("Assignees"),
            "start": self.env._("Start"),
            "end": self.env._("End"),
            "planned_hours": self.env._("Estimate h"),
            "spent_hours": self.env._("Spent h"),
            "progress": self.env._("Progress"),
            "stage": self.env._("Stage"),
            "size": self.env._("Size"),
            "task_type": self.env._("Task Type"),
            "tags": self.env._("Tags"),
            "baseline_start": self.env._("Baseline Start"),
            "baseline_end": self.env._("Baseline End"),
        }

    def _sheet_title(self):
        """The translated title as Excel takes it: Odoo's patched add_worksheet drops the characters
        Excel refuses and cuts it to 31, but leaves the apostrophes Excel refuses at either end."""
        sheet_title = re.sub(r"[\[\]:*?/\\]", "", self.env._("Gantt Chart"))[:31].strip("'")
        return sheet_title or "Gantt Chart"

    def _time_column_limit(self, chart_column_keys, show_baseline):
        return GANTT_EXCEL_MAX_COLUMNS - len(self._fixed_column_keys(chart_column_keys, show_baseline))

    def _readable_rows(self, rows):
        task_ids = list({row["task_id"] for row in rows if row["kind"] != "group"})
        # the chart draws archived parents of its tasks, so the export keeps them too
        tasks = self.env["project.task"].with_context(active_test=False).search([("id", "in", task_ids)])
        tasks_by_id = {task.id: task for task in tasks.with_env(self.env)}
        readable_rows = [row for row in rows if row["kind"] == "group" or row["task_id"] in tasks_by_id]
        return readable_rows, tasks_by_id

    def _readable_rows_error(self, readable_rows):
        """Return the message refusing rows that leave no task to write, or False."""
        if self._has_task_rows(readable_rows):
            return False
        return self.env._("No tasks with planned dates")

    def _has_task_rows(self, rows):
        return any(row["kind"] != "group" for row in rows)

    def _sheet_rows(self, rows):
        unscheduled_rows = [row for row in rows if row["kind"] == "unscheduled"]
        sheet_rows = [row for row in rows if row["kind"] != "unscheduled"]
        if unscheduled_rows:
            label = self.env._("Unscheduled (%s)", len(unscheduled_rows))
            sheet_rows.append({"kind": "group", "level": 0, "label": label})
        return sheet_rows + unscheduled_rows

    def _row_task(self, row, tasks_by_id):
        """Empty for a stage history row."""
        if row["kind"] in ("task", "unscheduled"):
            return tasks_by_id[row["task_id"]]
        return self.env["project.task"]

    def _workbook_content(self, rows, tasks_by_id, options):
        show_baseline = bool(options.get("show_baseline"))
        chart_column_keys = options["chart_columns"]
        fixed_column_keys = self._fixed_column_keys(chart_column_keys, show_baseline)
        first_time_column = len(fixed_column_keys)
        columns = options["columns"]
        column_starts = self._column_starts(columns)
        today = fields.Date.context_today(self)
        today_index = self._today_index(column_starts, options["scale"], today)
        output = io.BytesIO()
        workbook = xlsxwriter.Workbook(output, {"in_memory": True})
        worksheet = workbook.add_worksheet(self._sheet_title())
        formats = {}
        sheet_rows = self._sheet_rows(rows)
        header_row = self._write_legend(workbook, worksheet, formats, options.get("stage_legend") or [])
        fixed_widths = self._fixed_column_widths(fixed_column_keys, sheet_rows)
        self._set_column_widths(worksheet, fixed_widths, len(columns), options["scale"])
        body_row = self._write_header(workbook, worksheet, formats, header_row, fixed_column_keys, columns, today_index)
        for row_index, row in enumerate(sheet_rows, start=body_row):
            worksheet.set_row(row_index, 22)
            if row["kind"] == "group":
                self._write_group_row(workbook, worksheet, formats, row_index, first_time_column, row)
            else:
                task = self._row_task(row, tasks_by_id)
                self._write_task_row(
                    workbook,
                    worksheet,
                    formats,
                    row_index,
                    first_time_column,
                    row,
                    task,
                    column_starts,
                    chart_column_keys,
                    show_baseline,
                    today,
                )
        self._write_source_sheet(workbook, sheet_rows, tasks_by_id, chart_column_keys)
        workbook.close()
        return output.getvalue()

    def _template_content(self):
        """The header of the export over the columns an import reads."""
        output = io.BytesIO()
        workbook = xlsxwriter.Workbook(output, {"in_memory": True})
        worksheet = workbook.add_worksheet(self._sheet_title())
        column_keys = GANTT_EXCEL_TASK_COLUMN_KEYS + tuple(
            key for key in GANTT_EXCEL_CHART_COLUMN_KEYS if key not in ("spent_hours", "progress", "size")
        )
        self._set_column_widths(worksheet, [GANTT_EXCEL_COLUMN_WIDTHS[key] for key in column_keys], 0, "day")
        self._write_titles(workbook, worksheet, {}, 0, column_keys)
        worksheet.freeze_panes(2, 2)
        # no row of it: each row filled in is a new task
        self._write_source_sheet(workbook, [], {}, [])
        workbook.close()
        return output.getvalue()

    def _write_source_sheet(self, workbook, sheet_rows, tasks_by_id, chart_column_keys):
        """Keep the cells of each row as text, hidden: the kind of the row, then a column per key."""
        worksheet = workbook.add_worksheet(GANTT_EXCEL_SOURCE_SHEET)
        worksheet.hide()
        column_keys = (*GANTT_EXCEL_TASK_COLUMN_KEYS, *chart_column_keys)
        for column, title in enumerate(("kind", *column_keys)):
            worksheet.write_string(0, column, title)
        for row_index, row in enumerate(sheet_rows, start=1):
            worksheet.write_string(row_index, 0, row["kind"])
            cells = {"task": row.get("label") or ""}
            if row["kind"] != "group":
                task = self._row_task(row, tasks_by_id)
                cells = {**self._chart_cell_values(task, self._row_days(row)), **self._task_cell_values(task, row)}
            for column, key in enumerate(column_keys, start=1):
                if text := self._cell_text(key, cells.get(key)):
                    worksheet.write_string(row_index, column, text)

    @api.model
    def _cell_text(self, key, value):
        """The value of a cell of column key as a text that compares: a day in ISO form, hours to two
        decimals, and a number typed in a column of texts as it reads."""
        if value is None or value is False:
            return ""
        if isinstance(value, date):
            return value.isoformat()[:10]
        if key in GANTT_EXCEL_NUMBER_COLUMN_KEYS:
            try:
                return f"{float(value):.2f}"
            except ValueError:
                return str(value).strip()
        if isinstance(value, float) and value.is_integer():
            value = int(value)
        return str(value).strip()

    def _task_cell_values(self, task, row):
        """The cells left of the chart's columns. The name of a task is its own, without the project the
        chart puts before it."""
        if not task:
            return {"key": "", "task": row.get("label") or "", "project": "", "parent": ""}
        # sudo: who reads a task reads the names of its project and its parent, as core reads a many-to-one
        parent = task.parent_id.sudo()
        return {
            "key": task.key or "",
            "task": task.name,
            "project": self.env["project.project"]._get_project_label(task.project_id),
            "parent": parent.key or parent.name or "",
        }

    def _column_starts(self, columns):
        return [date.fromisoformat(column["start_day"]) for column in columns]

    def _column_index(self, column_starts, day):
        return bisect.bisect_right(column_starts, day) - 1

    def _column_indexes(self, column_starts, first_day, last_day):
        if not (first_day and last_day):
            return set()
        first_index = self._column_index(column_starts, first_day)
        return set(range(first_index, self._column_index(column_starts, last_day) + 1))

    def _last_column_end(self, column_starts, scale):
        last_start = column_starts[-1]
        if scale == "day":
            return last_start + timedelta(days=1)
        next_month = (last_start.replace(day=1) + timedelta(days=32)).replace(day=1)
        if scale == "month":
            return next_month
        # the first week column starts on the chart's first weekday
        days_into_week = (last_start - column_starts[0]).days % 7
        return min(last_start + timedelta(days=7 - days_into_week), next_month)

    def _today_index(self, column_starts, scale, today):
        index = self._column_index(column_starts, today)
        if index < 0 or (index == len(column_starts) - 1 and today >= self._last_column_end(column_starts, scale)):
            return None
        return index

    def _color(self, color):
        return color if isinstance(color, str) and GANTT_EXCEL_HEX_COLOR.fullmatch(color) else GANTT_EXCEL_BAR_COLOR

    def _cell_format(self, workbook, formats, **properties):
        key = tuple(properties.items())
        if key not in formats:
            formats[key] = workbook.add_format(properties)
        return formats[key]

    def _cell(self, workbook, formats, **properties):
        return self._cell_format(workbook, formats, border=1, valign="vcenter", font_size=9, **properties)

    def _write_text(self, worksheet, row_index, column, text, text_format):
        if text:
            worksheet.write_string(row_index, column, text, text_format)
        else:
            worksheet.write_blank(row_index, column, None, text_format)

    def _write_day(self, workbook, worksheet, formats, row_index, column, day):
        day_format = self._cell(workbook, formats, num_format="dd mmm")
        if day:
            worksheet.write_datetime(row_index, column, day, day_format)
        else:
            worksheet.write_blank(row_index, column, None, day_format)

    def _write_legend(self, workbook, worksheet, formats, stage_legend):
        """Write one colour swatch and stage name per row and return the row the header goes on."""
        name_format = self._cell_format(workbook, formats, valign="vcenter", font_size=9)
        for row_index, stage in enumerate(stage_legend):
            swatch_format = self._cell_format(workbook, formats, bg_color=self._color(stage.get("color")), border=1)
            worksheet.write_blank(row_index, 0, None, swatch_format)
            self._write_text(worksheet, row_index, 1, stage.get("name"), name_format)
        return len(stage_legend) + 1 if stage_legend else 0

    def _row_level(self, row):
        return min(row.get("level") or 0, GANTT_EXCEL_MAX_INDENT)

    def _fixed_column_widths(self, fixed_column_keys, sheet_rows):
        """The Key column widens with the deepest row that has a key, so its indented key stays whole."""
        deepest_level = max(
            (self._row_level(row) for row in sheet_rows if row["kind"] in ("task", "unscheduled")), default=0
        )
        widths = [GANTT_EXCEL_COLUMN_WIDTHS[key] for key in fixed_column_keys]
        widths[0] += GANTT_EXCEL_INDENT_WIDTH * deepest_level
        return widths

    def _set_column_widths(self, worksheet, fixed_widths, time_column_count, scale):
        for column, width in enumerate(fixed_widths):
            worksheet.set_column(column, column, width)
        if time_column_count:
            first_time_column = len(fixed_widths)
            last_column = first_time_column + time_column_count - 1
            worksheet.set_column(first_time_column, last_column, GANTT_EXCEL_SCALE_WIDTHS[scale])

    def _write_header(self, workbook, worksheet, formats, row_index, fixed_column_keys, columns, today_index):
        """Write the titles over two rows, the time columns' groups above their labels, and return the
        row the body starts on."""
        first_time_column = len(fixed_column_keys)
        self._write_titles(workbook, worksheet, formats, row_index, fixed_column_keys)
        self._write_column_groups(workbook, worksheet, formats, row_index, first_time_column, columns)
        self._write_column_labels(workbook, worksheet, formats, row_index + 1, first_time_column, columns, today_index)
        worksheet.freeze_panes(row_index + 2, first_time_column)
        return row_index + 2

    def _write_titles(self, workbook, worksheet, formats, row_index, fixed_column_keys):
        title_format = self._cell_format(
            workbook,
            formats,
            bold=True,
            bg_color="#875A7B",
            font_color="#FFFFFF",
            border=1,
            text_wrap=True,
            align="center",
            valign="vcenter",
        )
        titles = self._column_titles()
        for column, key in enumerate(fixed_column_keys):
            worksheet.merge_range(row_index, column, row_index + 1, column, titles[key], title_format)

    def _write_column_groups(self, workbook, worksheet, formats, row_index, first_time_column, columns):
        group_format = self._cell(workbook, formats, bold=True, bg_color=GANTT_EXCEL_HEADER_COLOR, align="center")
        for group, grouped_columns in groupby(enumerate(columns), key=lambda item: item[1]["group"]):
            indexes = [index for index, _column in grouped_columns]
            first_column = first_time_column + indexes[0]
            if len(indexes) > 1:
                last_column = first_time_column + indexes[-1]
                worksheet.merge_range(row_index, first_column, row_index, last_column, "", group_format)
            self._write_text(worksheet, row_index, first_column, group, group_format)

    def _write_column_labels(self, workbook, worksheet, formats, row_index, first_time_column, columns, today_index):
        for index, column in enumerate(columns):
            bg_color = GANTT_EXCEL_TODAY_COLOR if index == today_index else GANTT_EXCEL_HEADER_COLOR
            label_format = self._cell(workbook, formats, bold=True, bg_color=bg_color, align="center")
            self._write_text(worksheet, row_index, first_time_column + index, column["label"], label_format)

    def _write_group_row(self, workbook, worksheet, formats, row_index, first_time_column, row):
        group_format = self._cell(workbook, formats, bold=True, bg_color=GANTT_EXCEL_HEADER_COLOR)
        for column in range(first_time_column):
            worksheet.write_blank(row_index, column, None, group_format)
        label_format = self._cell(
            workbook, formats, bold=True, bg_color=GANTT_EXCEL_HEADER_COLOR, indent=self._row_level(row)
        )
        self._write_text(worksheet, row_index, 1, row.get("label"), label_format)

    def _write_task_row(
        self,
        workbook,
        worksheet,
        formats,
        row_index,
        first_time_column,
        row,
        task,
        column_starts,
        chart_column_keys,
        show_baseline,
        today,
    ):
        days = self._row_days(row)
        self._write_task_cells(
            workbook, worksheet, formats, row_index, row, task, days, chart_column_keys, show_baseline, today
        )
        bar_indexes = self._column_indexes(column_starts, days["start_day"], days["end_day"])
        baseline_indexes = set()
        if show_baseline:
            baseline_indexes = self._column_indexes(column_starts, days["baseline_start"], days["baseline_end"])
        self._write_bar(
            workbook,
            worksheet,
            formats,
            row_index,
            first_time_column,
            bar_indexes,
            baseline_indexes,
            self._color(row.get("color")),
            bool(row.get("overdue")),
            bool(row.get("milestone")),
        )

    def _row_days(self, row):
        days = {key: date.fromisoformat(row[key]) if row.get(key) else None for key in GANTT_EXCEL_DAY_KEYS}
        days["end_day"] = days["end_day"] or days["start_day"]
        return days

    def _write_task_cells(
        self, workbook, worksheet, formats, row_index, row, task, days, chart_column_keys, show_baseline, today
    ):
        indented_format = self._cell(workbook, formats, text_wrap=True, indent=self._row_level(row))
        text_format = self._cell(workbook, formats, text_wrap=True)
        for column, (key, text) in enumerate(self._task_cell_values(task, row).items()):
            self._write_text(
                worksheet, row_index, column, text, indented_format if key in ("key", "task") else text_format
            )
        cell_values = self._chart_cell_values(task, days)
        is_end_past = self._is_end_past(task, cell_values["end"], today)
        first_chart_column = len(GANTT_EXCEL_TASK_COLUMN_KEYS)
        for column, key in enumerate(chart_column_keys, start=first_chart_column):
            cell_format = self._chart_cell_format(workbook, formats, key, is_end_past)
            self._write_chart_cell(worksheet, row_index, column, cell_values[key], cell_format)
        if show_baseline:
            baseline_column = first_chart_column + len(chart_column_keys)
            self._write_day(workbook, worksheet, formats, row_index, baseline_column, days["baseline_start"])
            self._write_day(workbook, worksheet, formats, row_index, baseline_column + 1, days["baseline_end"])

    def _chart_cell_values(self, task, days):
        """The chart's cell of each of its columns for the row's task. An empty text cell is "", an
        empty day or number cell is None."""
        column_values = task._gantt_column_values()
        start_day, end_day = self._start_and_end_days(task, column_values, days)
        return {
            "priority": column_values["priority_label"],
            "assignees": ", ".join(task.user_ids.mapped("name")),
            "start": start_day,
            "end": end_day,
            "planned_hours": task.allocated_hours or None,
            "spent_hours": task.effective_hours or None,
            "progress": min(max(task.progress, 0), 1) if task else None,
            "stage": task.stage_id.name or "",
            "size": column_values["size_label"],
            "task_type": column_values["task_type_label"],
            "tags": column_values["tag_names"],
        }

    def _is_end_past(self, task, end_day, today):
        return bool(task) and not task.is_closed and bool(end_day) and end_day < today

    def _chart_cell_format(self, workbook, formats, key, is_end_past):
        properties = GANTT_EXCEL_CHART_CELL_FORMATS.get(key, GANTT_EXCEL_TEXT_CELL_FORMAT)
        if key == "end" and is_end_past:
            properties = dict(properties, bold=True, font_color=GANTT_EXCEL_OVERDUE_COLOR)
        return self._cell(workbook, formats, **properties)

    def _write_chart_cell(self, worksheet, row_index, column, value, cell_format):
        # write() takes a text starting with "=" for a formula
        if isinstance(value, str):
            self._write_text(worksheet, row_index, column, value, cell_format)
        else:
            worksheet.write(row_index, column, value, cell_format)

    def _start_and_end_days(self, task, column_values, days):
        """The task's own planned days as the chart's Start and End show them, not its bar's padded days;
        a history row's are its period's."""
        if not task:
            return days["start_day"], days["end_day"]
        return (
            fields.Date.to_date(column_values["planned_day_start"]),
            fields.Date.to_date(column_values["planned_day_end"]),
        )

    def _write_bar(
        self,
        workbook,
        worksheet,
        formats,
        row_index,
        first_time_column,
        bar_indexes,
        baseline_indexes,
        color,
        is_overdue,
        is_milestone,
    ):
        bar_properties = self._bar_properties(color, is_overdue, is_milestone)
        for index in sorted(bar_indexes | baseline_indexes):
            properties = dict(bar_properties) if index in bar_indexes else {}
            if index in baseline_indexes:
                properties.update(bottom=5, bottom_color=GANTT_EXCEL_BASELINE_COLOR)
            mark = "◆" if is_milestone and index in bar_indexes else ""
            cell_format = self._cell_format(workbook, formats, **properties)
            self._write_text(worksheet, row_index, first_time_column + index, mark, cell_format)

    def _bar_properties(self, color, is_overdue, is_milestone):
        if is_milestone:
            properties = {"font_color": color, "bold": True, "align": "center", "font_size": 9}
        else:
            properties = {"bg_color": color}
        if is_overdue:
            properties.update(border=2, border_color=GANTT_EXCEL_OVERDUE_COLOR)
        else:
            properties["border"] = 1
        return properties
