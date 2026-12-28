import base64
import io
from datetime import date, datetime, time, timedelta
from uuid import uuid4

import openpyxl
from freezegun import freeze_time
from openpyxl.utils import get_column_letter

from odoo import Command, fields
from odoo.tests.common import tagged

from odoo.addons.project_team_dashboard.models.project_gantt_excel import (
    GANTT_EXCEL_BASELINE_COLOR,
    GANTT_EXCEL_BASELINE_COLUMN_KEYS,
    GANTT_EXCEL_DAY_RANGE,
    GANTT_EXCEL_INDENT_WIDTH,
    GANTT_EXCEL_MAX_COLUMNS,
    GANTT_EXCEL_MAX_ID,
    GANTT_EXCEL_MAX_INDENT,
    GANTT_EXCEL_MAX_ROWS,
    GANTT_EXCEL_OVERDUE_COLOR,
    GANTT_EXCEL_TODAY_COLOR,
)
from odoo.addons.project_team_dashboard.models.res_users import GANTT_COLUMN_KEYS

from .common import TeamDashboardCommon

EVERY_CHART_COLUMN = ("priority",) + GANTT_COLUMN_KEYS
CHART_COLUMN_LABELS = {
    "priority": "Priority",
    "assignees": "Assignees",
    "start": "Start",
    "end": "End",
    "planned_hours": "Estimate h",
    "spent_hours": "Spent h",
    "progress": "Progress",
    "stage": "Stage",
    "size": "Size",
    "task_type": "Task Type",
    "tags": "Tags",
}
TASK_TITLES = ["Key", "Task", "Project", "Parent"]
COLUMN_TITLES = TASK_TITLES + [CHART_COLUMN_LABELS[key] for key in EVERY_CHART_COLUMN]
KEY_COLUMN = COLUMN_TITLES.index("Key")
TASK_COLUMN = COLUMN_TITLES.index("Task")
TASK_TYPE_COLUMN = COLUMN_TITLES.index("Task Type")
ASSIGNEES_COLUMN = COLUMN_TITLES.index("Assignees")
START_COLUMN = COLUMN_TITLES.index("Start")
END_COLUMN = COLUMN_TITLES.index("End")
STAGE_COLUMN = COLUMN_TITLES.index("Stage")
SIZE_COLUMN = COLUMN_TITLES.index("Size")
TAGS_COLUMN = COLUMN_TITLES.index("Tags")
PRIORITY_COLUMN = COLUMN_TITLES.index("Priority")
READER_LANG = "fr_FR"
READER_TZ = "Asia/Tokyo"


def excel_rgb(color):
    return "FF" + color[1:].upper()


def time_column(day, label, group):
    return {"start_day": day.isoformat(), "label": label, "group": group}


def day_columns(rows, show_baseline=False):
    """The columns the chart sends at Day scale: one a day over the rows' days and a day either side."""
    day_keys = ("start_day", "end_day") + (("baseline_start", "baseline_end") if show_baseline else ())
    days = [date.fromisoformat(row[key]) for row in rows for key in day_keys if row.get(key)]
    if not days:
        return []
    first_day = min(days) - timedelta(days=1)
    return [
        time_column(day, str(day.day), day.strftime("%B %Y"))
        for day in (first_day + timedelta(days=offset) for offset in range((max(days) - first_day).days + 2))
    ]


def week_columns(column_starts):
    return [
        time_column(day, day.strftime("%V") if day.weekday() == 0 else "", day.strftime("%B %Y"))
        for day in column_starts
    ]


@tagged("post_install", "-at_install")
class TestGanttExcelExport(TeamDashboardCommon):
    """Tests for export_gantt_excel, which writes the rows the Gantt chart drew."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # project_ai_driven gives tasks no key under --test-enable without this flag
        keyed_env = cls.env(context=dict(cls.env.context, test_project_key=True))
        cls.Project = keyed_env["project.project"]
        cls.Task = keyed_env["project.task"]
        cls.project = cls.Project.create({"name": "Gantt Export Project", "is_ai_driven": True})
        cls.now = fields.Datetime.now()
        cls.today = fields.Date.today()
        cls.task_a = cls.Task.create(
            {
                "name": "Backend API",
                "project_id": cls.project.id,
                "stage_id": cls.stage_in_progress.id,
                "planned_date_start": cls.now,
                "planned_date_end": cls.now + timedelta(days=5),
                "user_ids": [Command.set(cls.user_dev1.ids)],
            },
        )
        cls.task_b = cls.Task.create(
            {
                "name": "Frontend UI",
                "project_id": cls.project.id,
                "stage_id": cls.stage_backlog.id,
                "planned_date_start": cls.now + timedelta(days=3),
                "planned_date_end": cls.now + timedelta(days=10),
            },
        )

    def _task_row(self, task, offset=0, length=4, **values):
        start_day = self.today + timedelta(days=offset)
        row = {
            "kind": "task",
            "level": 0,
            "task_id": task.id,
            "label": task.name,
            "start_day": start_day.isoformat(),
            "end_day": (start_day + timedelta(days=length)).isoformat(),
            "color": "#5dade2",
            "overdue": False,
        }
        row.update(values)
        return row

    def _options(self, rows, **options):
        return self._scale_options("day", day_columns(rows, options.get("show_baseline")), **options)

    def _scale_options(self, scale, columns, **options):
        return dict({"scale": scale, "columns": columns, "chart_columns": list(EVERY_CHART_COLUMN)}, **options)

    def _export(self, rows, options=None, user=None, lang=None, tz=None):
        Project = self.Project.with_user(user) if user else self.Project
        if lang:
            Project = Project.with_context(lang=lang)
        if tz:
            Project = Project.with_context(tz=tz)
        return Project.export_gantt_excel([self.project.id], rows, self._options(rows) if options is None else options)

    def _sheet(self, rows, options=None, user=None, lang=None, tz=None):
        result = self._export(rows, options, user, lang, tz)
        return openpyxl.load_workbook(io.BytesIO(base64.b64decode(result["data"]))).active

    def _header(self, sheet):
        header_cells = next(row for row in sheet.iter_rows() if row[KEY_COLUMN].value == "Key")
        return header_cells[0].row, [cell.value for cell in header_cells]

    def _labels(self, sheet):
        header_row, _titles = self._header(sheet)
        return next(sheet.iter_rows(min_row=header_row + 1, max_row=header_row + 1))

    def _body(self, sheet):
        header_row, _titles = self._header(sheet)
        return list(sheet.iter_rows(min_row=header_row + 2))

    def _first_time_column(self, sheet):
        """The panes freeze at the first time column."""
        return sheet[sheet.freeze_panes].column - 1

    def _titles_before_the_time_columns(self, sheet):
        _header_row, titles = self._header(sheet)
        return titles[: self._first_time_column(sheet)]

    def _time_cells(self, sheet_row, show_baseline=False):
        baseline_columns = GANTT_EXCEL_BASELINE_COLUMN_KEYS if show_baseline else ()
        return sheet_row[len(COLUMN_TITLES) + len(baseline_columns) :]

    def _is_red_and_bold(self, cell):
        return bool(cell.font.b) and getattr(cell.font.color, "rgb", None) == excel_rgb(GANTT_EXCEL_OVERDUE_COLOR)

    def _day_cells(self, sheet_row, columns, first_day, last_day, show_baseline=False):
        column_starts = [column["start_day"] for column in columns]
        first_index = column_starts.index(first_day.isoformat())
        last_index = column_starts.index(last_day.isoformat())
        return self._time_cells(sheet_row, show_baseline)[first_index : last_index + 1]

    def _planned_days(self, task):
        """The task's planned days as the chart's Start and End cells show them."""
        column_values = task._gantt_column_values()
        return tuple(fields.Date.to_date(column_values[key]) for key in ("planned_day_start", "planned_day_end"))

    def _start_and_end(self, sheet_row):
        return tuple(
            sheet_row[column].value and sheet_row[column].value.date() for column in (START_COLUMN, END_COLUMN)
        )

    def _week_columns_around_a_month_start(self):
        month_start = date(2026, 10, 1)
        self.assertNotEqual(month_start.weekday(), 0, "the month starts inside a week")
        week_start = month_start - timedelta(days=month_start.weekday())
        column_starts = [week_start - timedelta(weeks=1), week_start, month_start]
        column_starts += [week_start + timedelta(weeks=weeks) for weeks in (1, 2)]
        return week_start, month_start, week_columns(column_starts)

    def test_export_returns_data(self):
        """export_gantt_excel with rows returns data and filename."""
        result = self._export([self._task_row(self.task_a), self._task_row(self.task_b, offset=3)])
        self.assertIn("data", result, "Result must contain 'data' key")
        self.assertIn("filename", result, "Result must contain 'filename' key")
        self.assertTrue(result["data"], "Data should not be empty")
        self.assertTrue(result["filename"], "Filename should not be empty")

    def test_export_without_rows_returns_an_error(self):
        """A chart that drew no rows returns an error."""
        result = self._export([])
        self.assertIn("error", result, "Result must contain 'error' when no rows are sent")
        self.assertNotIn("data", result)

    def test_export_no_projects_selected(self):
        """Empty project_ids list returns an error."""
        rows = [self._task_row(self.task_a)]
        result = self.Project.export_gantt_excel([], rows, self._options(rows))
        self.assertEqual(result.get("error"), "No projects selected")
        self.assertNotIn("data", result)

    def test_export_filename_contains_project_name(self):
        """Filename should contain the project name."""
        result = self._export([self._task_row(self.task_a)])
        self.assertIn("filename", result)
        self.assertIn(self.project.name.replace(" ", "_"), result["filename"])
        self.assertTrue(result["filename"].endswith(".xlsx"))

    def test_export_data_is_valid_base64(self):
        """Returned data is valid base64 that decodes without error."""
        result = self._export([self._task_row(self.task_a)])
        self.assertIn("data", result)
        try:
            decoded = base64.b64decode(result["data"])
        except ValueError as exc:
            self.fail("base64 decode failed: %s" % exc)
        self.assertTrue(decoded[:2] == b"PK", "Decoded data should be a valid ZIP/XLSX file")

    def test_only_a_row_drawn_as_a_point_gets_a_diamond(self):
        day = self.today + timedelta(days=2)
        milestone_task = self.Task.create(
            {
                "name": "Release",
                "project_id": self.project.id,
                "task_type": "milestone",
                "planned_date_start": self.now,
                "planned_date_end": self.now + timedelta(days=1),
            },
        )
        deadline_task = self.Task.create({"name": "Deadline Only", "project_id": self.project.id, "date_deadline": day})
        self.assertTrue(self.task_a.planned_date_start and self.task_a.task_type != "milestone")
        rows = {
            "milestone drawn as a point": self._task_row(milestone_task, offset=2, length=0, milestone=True),
            "one-day milestone drawn as a bar": self._task_row(milestone_task, offset=2, length=0),
            "planned task drawn as a point": self._task_row(self.task_a, offset=2, length=0, milestone=True),
            "deadline-only task drawn as a point": self._task_row(deadline_task, offset=2, length=0, milestone=True),
            "one-day ordinary task": self._task_row(self.task_a, offset=2, length=0),
            "one-day history row": self._task_row(milestone_task, offset=2, length=0, kind="history"),
        }
        options = self._options(list(rows.values()))
        sheet = self._sheet(list(rows.values()), options)
        marks = {
            case: self._day_cells(written_row, options["columns"], day, day)[0].value
            for case, written_row in zip(rows, self._body(sheet))
        }
        self.assertEqual(
            marks,
            {
                "milestone drawn as a point": "◆",
                "one-day milestone drawn as a bar": None,
                "planned task drawn as a point": "◆",
                "deadline-only task drawn as a point": "◆",
                "one-day ordinary task": None,
                "one-day history row": None,
            },
        )

    def test_rows_are_written_in_order_indented_by_level(self):
        rows = [
            {"kind": "group", "level": 0, "task_id": False, "label": self.user_dev1.name},
            self._task_row(self.task_b, offset=5, level=1),
            self._task_row(self.task_a, level=2),
        ]
        body = self._body(self._sheet(rows))
        self.assertEqual([row[TASK_COLUMN].value for row in body], [row["label"] for row in rows])
        self.assertEqual([row[TASK_COLUMN].alignment.indent for row in body], [row["level"] for row in rows])
        self.assertEqual(
            [row[KEY_COLUMN].alignment.indent for row in body[1:]],
            [row["level"] for row in rows[1:]],
            "a task row's key is indented as its name",
        )
        self.assertTrue(all(row[KEY_COLUMN].alignment.wrap_text for row in body[1:]), "a long key wraps")
        self.assertTrue(self.task_b.key)
        self.assertEqual(body[1][KEY_COLUMN].value, self.task_b.key, "a task row takes its key from the task")
        self.assertIsNone(body[0][KEY_COLUMN].value, "a group row has no key")

    def test_fixed_column_widths_widen_the_key_column_with_the_deepest_task_row(self):
        deepest_key_level = 3
        flat_rows = [self._task_row(self.task_a)]
        deep_rows = flat_rows + [
            self._task_row(self.task_b, level=deepest_key_level - 1),
            self._task_row(self.task_b, level=deepest_key_level, kind="unscheduled", start_day=False, end_day=False),
            self._task_row(self.task_a, level=deepest_key_level + 1, kind="history"),
            {"kind": "group", "level": deepest_key_level + 2, "task_id": False, "label": self.user_dev1.name},
        ]
        key_letter = get_column_letter(KEY_COLUMN + 1)
        flat_width = self._sheet(flat_rows).column_dimensions[key_letter].width
        deep_width = self._sheet(deep_rows).column_dimensions[key_letter].width
        self.assertAlmostEqual(deep_width - flat_width, GANTT_EXCEL_INDENT_WIDTH * deepest_key_level)

    def test_history_row_is_written_with_its_days_and_colour(self):
        start_day = self.today + timedelta(days=1)
        end_day = start_day + timedelta(days=2)
        history_row = {
            "kind": "history",
            "level": 1,
            "task_id": self.task_a.id,
            "label": self.stage_backlog.name,
            "start_day": start_day.isoformat(),
            "end_day": end_day.isoformat(),
            "color": "#8e7cc3",
            "overdue": False,
        }
        self.task_a.write(
            {
                "allocated_hours": 10,
                "tag_ids": [Command.set(self.env["project.tags"].create({"name": "Firmware %s" % uuid4().hex}).ids)],
            }
        )
        rows = [self._task_row(self.task_a), history_row]
        options = self._options(rows)
        written_row = self._body(self._sheet(rows, options))[1]
        self.assertEqual(written_row[TASK_COLUMN].value, self.stage_backlog.name)
        self.assertTrue(self.task_a.key and self.task_a.user_ids and self.task_a.stage_id)
        self.assertTrue(self.task_a.tshirt_estimate and self.task_a.tag_ids and self.task_a.priority_level)
        task_columns = (KEY_COLUMN, ASSIGNEES_COLUMN, STAGE_COLUMN, SIZE_COLUMN, TAGS_COLUMN, PRIORITY_COLUMN)
        self.assertEqual(
            [written_row[column].value for column in task_columns],
            [None] * len(task_columns),
            "a history row is not the task itself",
        )
        self.assertEqual(written_row[START_COLUMN].value.date(), start_day)
        self.assertEqual(written_row[END_COLUMN].value.date(), end_day)
        fills = {cell.fill.fgColor.rgb for cell in self._day_cells(written_row, options["columns"], start_day, end_day)}
        self.assertEqual(fills, {excel_rgb(history_row["color"])})

    def test_start_and_end_are_the_task_s_planned_days_while_the_bar_keeps_its_padded_days(self):
        planned_start = datetime.combine(self.today, time(20))
        planned_end = planned_start + timedelta(days=4)
        tasks = {
            "planned": self.Task.create(
                {
                    "name": "Planned both ways",
                    "project_id": self.project.id,
                    "planned_date_start": planned_start,
                    "planned_date_end": planned_end,
                }
            ),
            "start_only": self.Task.create(
                {"name": "Planned start only", "project_id": self.project.id, "planned_date_start": planned_start}
            ),
            "end_only": self.Task.create(
                {"name": "Planned end only", "project_id": self.project.id, "planned_date_end": planned_end}
            ),
        }
        planned_days = {name: self._planned_days(task.with_context(tz=READER_TZ)) for name, task in tasks.items()}
        self.assertNotEqual(planned_days["planned"][0], planned_start.date(), "the reader's day is not UTC's")
        self.assertEqual((planned_days["start_only"][1], planned_days["end_only"][0]), (None, None))
        one_day = timedelta(days=1)
        bar_days = {
            "planned": planned_days["planned"],
            "start_only": (planned_days["start_only"][0], planned_days["start_only"][0] + one_day),
            "end_only": (planned_days["end_only"][1] - one_day, planned_days["end_only"][1]),
        }
        rows = [
            self._task_row(task, start_day=bar_days[name][0].isoformat(), end_day=bar_days[name][1].isoformat())
            for name, task in tasks.items()
        ]
        options = self._options(rows)
        body = self._body(self._sheet(rows, options, tz=READER_TZ))
        self.assertEqual(
            {name: self._start_and_end(written_row) for name, written_row in zip(tasks, body)}, planned_days
        )
        bar_fills = {
            name: {cell.fill.fgColor.rgb for cell in self._day_cells(written_row, options["columns"], *bar_days[name])}
            for name, written_row in zip(tasks, body)
        }
        self.assertEqual(bar_fills, {name: {excel_rgb(row["color"])} for name, row in zip(tasks, rows)})

    def test_a_deadline_only_task_draws_its_diamond_with_start_and_end_blank(self):
        deadline = self.today + timedelta(days=3)
        deadline_task = self.Task.create(
            {"name": "Deadline Only", "project_id": self.project.id, "date_deadline": deadline}
        )
        self.assertEqual(self._planned_days(deadline_task.with_context(tz=READER_TZ)), (None, None))
        row = self._task_row(
            deadline_task, start_day=deadline.isoformat(), end_day=deadline.isoformat(), milestone=True
        )
        options = self._options([row])
        [written_row] = self._body(self._sheet([row], options, tz=READER_TZ))
        self.assertEqual(self._start_and_end(written_row), (None, None))
        fixed_cells = written_row[: len(COLUMN_TITLES)]
        self.assertEqual(
            [cell.value for cell in fixed_cells if isinstance(cell.value, datetime)], [], "the Deadline is in no cell"
        )
        [deadline_cell] = self._day_cells(written_row, options["columns"], deadline, deadline)
        self.assertEqual(deadline_cell.value, "◆")

    def test_row_of_unreadable_task_is_skipped(self):
        hidden_project = self.Project.create({"name": "Hidden Export", "privacy_visibility": "followers"})
        hidden_task = self.Task.create({"name": "Hidden Task", "project_id": hidden_project.id})
        self.assertFalse(hidden_task.with_user(self.user_dev2)._filtered_access("read"))
        self.assertTrue(self.task_a.with_user(self.user_dev2)._filtered_access("read"))
        rows = [self._task_row(self.task_a), self._task_row(hidden_task)]
        body = self._body(self._sheet(rows, user=self.user_dev2))
        self.assertEqual([row[TASK_COLUMN].value for row in body], [self.task_a.name])

    def test_bar_is_filled_with_the_row_colour(self):
        row = self._task_row(self.task_a, offset=2, length=3, color="#8e7cc3")
        options = self._options([row])
        [written_row] = self._body(self._sheet([row], options))
        start_day = fields.Date.to_date(row["start_day"])
        end_day = fields.Date.to_date(row["end_day"])
        bar_cells = self._day_cells(written_row, options["columns"], start_day, end_day)
        self.assertEqual({cell.fill.fgColor.rgb for cell in bar_cells}, {excel_rgb(row["color"])})
        day_before = start_day - timedelta(days=1)
        [padding_cell] = self._day_cells(written_row, options["columns"], day_before, day_before)
        self.assertNotEqual(padding_cell.fill.fgColor.rgb, excel_rgb(row["color"]))

    def test_stage_legend_is_written_above_the_header(self):
        legend = [
            {"name": self.stage_backlog.name, "color": "#5dade2"},
            {"name": self.stage_in_progress.name, "color": "#2ecb71"},
        ]
        row = self._task_row(self.task_a)
        sheet = self._sheet([row], self._options([row], stage_legend=legend))
        header_row, _titles = self._header(sheet)
        legend_rows = [row for row in sheet.iter_rows(max_row=header_row - 1) if row[1].value]
        self.assertEqual(
            [(row[0].fill.fgColor.rgb, row[1].value) for row in legend_rows],
            [(excel_rgb(stage["color"]), stage["name"]) for stage in legend],
        )

    def test_overdue_row_has_a_red_border(self):
        overdue_row = self._task_row(self.task_a, overdue=True)
        rows = [overdue_row, self._task_row(self.task_b)]
        options = self._options(rows)
        start_day = fields.Date.to_date(overdue_row["start_day"])
        overdue_cell, on_time_cell = (
            self._day_cells(row, options["columns"], start_day, start_day)[0]
            for row in self._body(self._sheet(rows, options))
        )
        self.assertEqual(overdue_cell.border.top.color.rgb, excel_rgb(GANTT_EXCEL_OVERDUE_COLOR))
        self.assertNotEqual(
            on_time_cell.border.top.color and on_time_cell.border.top.color.rgb,
            excel_rgb(GANTT_EXCEL_OVERDUE_COLOR),
        )

    def test_baseline_columns_only_with_show_baseline(self):
        baseline_start = self.today - timedelta(days=2)
        baseline_end = self.today + timedelta(days=1)
        row = self._task_row(
            self.task_a, baseline_start=baseline_start.isoformat(), baseline_end=baseline_end.isoformat()
        )
        options = self._options([row], show_baseline=True)
        sheet = self._sheet([row], options)
        _header_row, titles = self._header(sheet)
        self.assertEqual(titles[len(COLUMN_TITLES) : len(COLUMN_TITLES) + 2], ["Baseline Start", "Baseline End"])
        [written_row] = self._body(sheet)
        self.assertEqual(written_row[titles.index("Baseline Start")].value.date(), baseline_start)
        self.assertEqual(written_row[titles.index("Baseline End")].value.date(), baseline_end)
        baseline_borders = {
            (cell.border.bottom.style, cell.border.bottom.color.rgb)
            for cell in self._day_cells(
                written_row, options["columns"], baseline_start, baseline_end, show_baseline=True
            )
        }
        self.assertEqual(baseline_borders, {("thick", excel_rgb(GANTT_EXCEL_BASELINE_COLOR))})

        hidden_sheet = self._sheet([row])
        _header_row, hidden_titles = self._header(hidden_sheet)
        self.assertNotIn("Baseline Start", hidden_titles)
        self.assertNotIn("Baseline End", hidden_titles)

    def test_size_tags_and_priority_are_written_as_the_form_shows_them(self):
        tags = self.env["project.tags"].create(
            [{"name": "Firmware %s" % uuid4().hex}, {"name": "Customer Visible %s" % uuid4().hex}]
        )
        self.task_a.write({"allocated_hours": 10, "priority_level": "4", "tag_ids": [Command.set(tags.ids)]})
        row = self._task_row(self.task_a)
        [written_row] = self._body(self._sheet([row]))
        selection_labels = {
            field_name: dict(self.task_a._fields[field_name]._description_selection(self.env))
            for field_name in ("tshirt_estimate", "priority_level")
        }
        self.assertTrue(self.task_a.tshirt_estimate, "an estimate gives the task a Size")
        self.assertEqual(
            [written_row[column].value for column in (SIZE_COLUMN, TAGS_COLUMN, PRIORITY_COLUMN)],
            [
                selection_labels["tshirt_estimate"][self.task_a.tshirt_estimate],
                ", ".join(tags.mapped("name")),
                selection_labels["priority_level"][self.task_a.priority_level],
            ],
        )

    def test_type_is_the_task_type_as_the_form_shows_it_in_the_reader_s_language(self):
        self.env["res.lang"]._activate_lang(READER_LANG)
        task_type_options = self.env["ir.model.fields"]._get("project.task", "task_type").selection_ids
        task_type_options.filtered(lambda option: option.value == "technical_debt").with_context(
            lang=READER_LANG
        ).name = "Dette technique"
        self.task_a.task_type = "technical_debt"
        rows = [self._task_row(self.task_a)]
        written_types = {}
        form_labels = {}
        for lang in ("en_US", READER_LANG):
            [written_row] = self._body(self._sheet(rows, lang=lang))
            written_types[lang] = written_row[TASK_TYPE_COLUMN].value
            reader_task = self.task_a.with_context(lang=lang)
            form_labels[lang] = dict(reader_task._fields["task_type"]._description_selection(reader_task.env))[
                reader_task.task_type
            ]
        self.assertNotEqual(form_labels["en_US"], form_labels[READER_LANG], "the reader's language has its own label")
        self.assertEqual(written_types, form_labels)

    def _chart_column(self, chart_columns, key):
        return len(TASK_TITLES) + chart_columns.index(key)

    def test_chart_columns_are_written_in_the_order_sent_under_the_chart_s_labels(self):
        tags = self.env["project.tags"].create({"name": "Firmware %s" % uuid4().hex})
        self.task_a.tag_ids = [Command.set(tags.ids)]
        priority_labels = dict(self.task_a._fields["priority_level"]._description_selection(self.env))
        chart_cells = {
            "Priority": priority_labels[self.task_a.priority_level],
            "Assignees": ", ".join(self.task_a.user_ids.mapped("name")),
            "Stage": self.task_a.stage_id.name,
            "Tags": tags.name,
        }
        row = self._task_row(self.task_a)
        orders = {
            "every column in the chart's order": list(EVERY_CHART_COLUMN),
            "some columns in another order": ["tags", "stage", "priority", "assignees"],
        }
        for case, chart_columns in orders.items():
            with self.subTest(case):
                sheet = self._sheet([row], self._options([row], chart_columns=chart_columns))
                titles = self._titles_before_the_time_columns(sheet)
                self.assertEqual(titles, TASK_TITLES + [CHART_COLUMN_LABELS[key] for key in chart_columns])
                [written_row] = self._body(sheet)
                written_cells = {title: cell.value for title, cell in zip(titles, written_row)}
                self.assertEqual({title: written_cells[title] for title in chart_cells}, chart_cells)

    def test_columns_the_chart_does_not_show_are_left_out(self):
        hidden_columns = ("assignees", "spent_hours", "stage")
        row = self._task_row(self.task_a)
        chart_columns = [key for key in EVERY_CHART_COLUMN if key not in hidden_columns]
        sheet = self._sheet([row], self._options([row], chart_columns=chart_columns))
        _header_row, titles = self._header(sheet)
        self.assertEqual([CHART_COLUMN_LABELS[key] for key in hidden_columns if CHART_COLUMN_LABELS[key] in titles], [])
        self.assertEqual(len(self._titles_before_the_time_columns(sheet)), len(TASK_TITLES + chart_columns))

    def test_priority_alone_comes_after_the_columns_of_the_task(self):
        row = self._task_row(self.task_a)
        sheet = self._sheet([row], self._options([row], chart_columns=["priority"]))
        self.assertEqual(self._titles_before_the_time_columns(sheet), TASK_TITLES + ["Priority"])
        [written_row] = self._body(sheet)
        priority_labels = dict(self.task_a._fields["priority_level"]._description_selection(self.env))
        self.assertEqual(
            [cell.value for cell in written_row[:5]],
            [
                self.task_a.key,
                self.task_a.name,
                self.Project._get_project_label(self.project),
                None,
                priority_labels[self.task_a.priority_level],
            ],
        )

    def test_estimate_and_spent_hours_are_one_decimal_numbers_left_empty_at_zero(self):
        self.task_a.allocated_hours = 12.25
        self.env["account.analytic.line"].create(
            {
                "name": "Reflow oven trial",
                "project_id": self.project.id,
                "task_id": self.task_a.id,
                "user_id": self.user_dev1.id,
                "unit_amount": 3.5,
            }
        )
        self.assertTrue(self.task_a.effective_hours)
        self.assertFalse(self.task_b.allocated_hours or self.task_b.effective_hours)
        rows = [self._task_row(self.task_a), self._task_row(self.task_b, offset=3)]
        chart_columns = ["priority", "planned_hours", "spent_hours"]
        hour_columns = [self._chart_column(chart_columns, key) for key in ("planned_hours", "spent_hours")]
        body = self._body(self._sheet(rows, self._options(rows, chart_columns=chart_columns)))
        self.assertEqual(
            [
                [(written_row[column].value, written_row[column].number_format) for column in hour_columns]
                for written_row in body
            ],
            [
                [(self.task_a.allocated_hours, "0.0"), (self.task_a.effective_hours, "0.0")],
                [(None, "0.0"), (None, "0.0")],
            ],
        )

    def test_progress_is_a_percent_of_the_estimate_capped_at_a_hundred(self):
        half_logged_task, overrun_task = self.Task.create(
            [
                {"name": "Half-logged reflow profile", "project_id": self.project.id, "allocated_hours": 4},
                {"name": "Overrun reflow profile", "project_id": self.project.id, "allocated_hours": 4},
            ]
        )
        self.env["account.analytic.line"].create(
            [
                {
                    "name": "Reflow oven trial",
                    "project_id": self.project.id,
                    "task_id": task.id,
                    "user_id": self.user_dev1.id,
                    "unit_amount": hours,
                }
                for task, hours in ((half_logged_task, 2), (overrun_task, 6))
            ]
        )
        self.assertTrue(0 < half_logged_task.progress < 1)
        self.assertGreater(overrun_task.effective_hours, overrun_task.allocated_hours)
        rows = [self._task_row(half_logged_task), self._task_row(overrun_task)]
        chart_columns = ["priority", "progress"]
        progress_column = self._chart_column(chart_columns, "progress")
        body = self._body(self._sheet(rows, self._options(rows, chart_columns=chart_columns)))
        self.assertEqual(
            [(written_row[progress_column].value, written_row[progress_column].number_format) for written_row in body],
            [(half_logged_task.progress, "0%"), (1.0, "0%")],
        )

    def test_end_is_red_and_bold_while_the_task_is_open_past_its_planned_end(self):
        today = fields.Date.context_today(self.Project.with_context(tz=READER_TZ))
        yesterday = today - timedelta(days=1)

        def planned_task(name, stage, end_day, **values):
            return self.Task.create(
                {
                    "name": name,
                    "project_id": self.project.id,
                    "stage_id": stage.id,
                    "planned_date_start": datetime.combine(end_day - timedelta(days=2), time(3)),
                    "planned_date_end": datetime.combine(end_day, time(3)),
                    **values,
                }
            )

        tasks = {
            "open, ended yesterday": planned_task("Late reflow trial", self.stage_in_progress, yesterday),
            "closed, ended yesterday": planned_task("Closed reflow trial", self.stage_done, yesterday, state="1_done"),
            "open, ends today": planned_task("Reflow trial due today", self.stage_in_progress, today),
        }
        self.assertEqual(
            [self._planned_days(task.with_context(tz=READER_TZ))[1] for task in tasks.values()],
            [yesterday, yesterday, today],
        )
        self.assertEqual([task.is_closed for task in tasks.values()], [False, True, False])
        rows = [self._task_row(task) for task in tasks.values()]
        chart_columns = ["priority", "start", "end"]
        start_column, end_column = (self._chart_column(chart_columns, key) for key in ("start", "end"))
        body = self._body(self._sheet(rows, self._options(rows, chart_columns=chart_columns), tz=READER_TZ))
        self.assertEqual(
            {
                case: (self._is_red_and_bold(written_row[start_column]), self._is_red_and_bold(written_row[end_column]))
                for case, written_row in zip(tasks, body)
            },
            {
                "open, ended yesterday": (False, True),
                "closed, ended yesterday": (False, False),
                "open, ends today": (False, False),
            },
        )

    def test_a_stage_history_row_that_ended_in_the_past_keeps_its_end_in_normal_text(self):
        late_task = self.Task.create(
            {
                "name": "Late solder paste trial",
                "project_id": self.project.id,
                "stage_id": self.stage_in_progress.id,
                "planned_date_start": self.now - timedelta(days=10),
                "planned_date_end": self.now - timedelta(days=2),
            }
        )
        history_row = self._task_row(late_task, offset=-8, length=3, kind="history", label=self.stage_backlog.name)
        self.assertLess(date.fromisoformat(history_row["end_day"]), self.today)
        rows = [self._task_row(late_task, offset=-10, length=8), history_row]
        task_cells, history_cells = self._body(self._sheet(rows))
        self.assertTrue(self._is_red_and_bold(task_cells[END_COLUMN]), "the open task's own End has passed")
        history_end = history_cells[END_COLUMN]
        self.assertEqual(history_end.value.date(), date.fromisoformat(history_row["end_day"]))
        self.assertFalse(history_end.font.b)
        self.assertNotEqual(getattr(history_end.font.color, "rgb", None), excel_rgb(GANTT_EXCEL_OVERDUE_COLOR))

    def test_start_and_end_show_the_day_month_and_year_as_the_chart_does(self):
        [written_row] = self._body(self._sheet([self._task_row(self.task_a)]))
        self.assertEqual(
            [(written_row[column].is_date, written_row[column].number_format) for column in (START_COLUMN, END_COLUMN)],
            [(True, "dd mmm yy")] * 2,
        )

    def test_an_unknown_or_repeated_chart_column_asks_for_a_reload(self):
        row = self._task_row(self.task_a)
        reload_error = self._export([row], ["show_baseline"])["error"]
        malformed_chart_columns = {
            "a column the chart does not have": ["priority", "deadline"],
            "a sheet title": ["priority", "Key"],
            "a column twice": ["priority", "end", "end"],
            "Priority twice": ["priority", "end", "priority"],
            "a number": ["priority", 1],
            "a column as a dict": [{"key": "end"}],
            "the keys in one text": "priority,end",
            "no columns": None,
        }
        for case, chart_columns in malformed_chart_columns.items():
            with self.subTest(case):
                options = self._options([row], chart_columns=chart_columns)
                self.assertEqual(self._export([row], options), {"error": reload_error})

    def test_a_page_that_sends_no_rows_is_told_to_reload(self):
        reload_error = self._export([self._task_row(self.task_a)], ["show_baseline"])
        self.assertIn("reload", reload_error["error"].lower())
        self.assertEqual(self.Project.export_gantt_excel([self.project.id]), reload_error)

    def test_baseline_and_time_columns_follow_the_chart_columns(self):
        baseline_start = self.today - timedelta(days=2)
        row = self._task_row(
            self.task_a,
            offset=1,
            length=2,
            baseline_start=baseline_start.isoformat(),
            baseline_end=self.today.isoformat(),
        )
        for chart_columns in (["priority"], list(EVERY_CHART_COLUMN)):
            with self.subTest(chart_columns=len(chart_columns)):
                options = self._options([row], show_baseline=True, chart_columns=chart_columns)
                sheet = self._sheet([row], options)
                baseline_column = len(TASK_TITLES + chart_columns)
                _header_row, titles = self._header(sheet)
                self.assertEqual(titles[baseline_column : baseline_column + 2], ["Baseline Start", "Baseline End"])
                self.assertEqual(self._first_time_column(sheet), baseline_column + 2)
                [written_row] = self._body(sheet)
                self.assertEqual(written_row[baseline_column].value.date(), baseline_start)
                column_starts = [column["start_day"] for column in options["columns"]]
                bar_indexes = range(column_starts.index(row["start_day"]), column_starts.index(row["end_day"]) + 1)
                filled = {
                    index
                    for index, cell in enumerate(written_row[baseline_column + 2 :])
                    if cell.fill.fgColor.rgb == excel_rgb(row["color"])
                }
                self.assertEqual(filled, set(bar_indexes))

        column_limit = GANTT_EXCEL_MAX_COLUMNS - len(TASK_TITLES + ["Priority"])
        one_column_more = self._task_row(self.task_a, length=column_limit - 2)
        result = self._export([one_column_more], self._options([one_column_more], chart_columns=["priority"]))
        self.assertNotIn("data", result)
        self.assertIn(str(column_limit), result["error"], "fewer chart columns leave room for more time columns")

    def test_unscheduled_tasks_close_the_sheet_in_their_own_section(self):
        undated_tasks = self.Task.create(
            [{"name": "Undated %s" % index, "project_id": self.project.id} for index in range(2)]
        )
        unscheduled_rows = [
            {
                "kind": "unscheduled",
                "level": 1,
                "task_id": task.id,
                "label": task.name,
                "start_day": False,
                "end_day": False,
                "color": False,
                "overdue": False,
            }
            for task in undated_tasks
        ]
        body = self._body(self._sheet(unscheduled_rows + [self._task_row(self.task_a)]))
        self.assertEqual(
            [row[TASK_COLUMN].value for row in body],
            [self.task_a.name, "Unscheduled (%s)" % len(undated_tasks)] + undated_tasks.mapped("name"),
        )
        self.assertEqual({row[START_COLUMN].value for row in body[2:]}, {None})

    def test_formula_like_task_name_stays_text(self):
        formula_task = self.Task.create({"name": "=SUM(A1)", "project_id": self.project.id})
        [written_row] = self._body(self._sheet([self._task_row(formula_task)]))
        self.assertEqual(written_row[TASK_COLUMN].data_type, "s")
        self.assertEqual(written_row[TASK_COLUMN].value, formula_task.name)

    def test_formula_like_tag_and_stage_names_stay_text(self):
        formula_stage = self.env["project.task.type"].create(
            {"name": '=HYPERLINK("http://x","stage")', "project_ids": [Command.link(self.project.id)]}
        )
        formula_tag = self.env["project.tags"].create({"name": '=HYPERLINK("http://x","%s")' % uuid4().hex})
        formula_task = self.Task.create(
            {
                "name": "Stencil print check",
                "project_id": self.project.id,
                "stage_id": formula_stage.id,
                "tag_ids": [Command.set(formula_tag.ids)],
            }
        )
        [written_row] = self._body(self._sheet([self._task_row(formula_task)]))
        self.assertEqual(
            {
                title: (written_row[column].data_type, written_row[column].value)
                for title, column in (("Stage", STAGE_COLUMN), ("Tags", TAGS_COLUMN))
            },
            {"Stage": ("s", formula_stage.name), "Tags": ("s", formula_tag.name)},
        )

    def test_formula_like_column_group_and_label_stay_text(self):
        row = self._task_row(self.task_a)
        columns = [dict(column, label="=1+1", group="=SUM(A1)") for column in day_columns([row])]
        sheet = self._sheet([row], self._scale_options("day", columns))
        header_row, _titles = self._header(sheet)
        group_cell = self._time_cells(next(sheet.iter_rows(min_row=header_row, max_row=header_row)))[0]
        label_cell = self._time_cells(self._labels(sheet))[0]
        self.assertEqual(
            [(cell.data_type, cell.value) for cell in (group_cell, label_cell)], [("s", "=SUM(A1)"), ("s", "=1+1")]
        )

    def test_range_wider_than_the_sheet_returns_an_error(self):
        result = self._export([self._task_row(self.task_a, length=GANTT_EXCEL_MAX_COLUMNS)])
        self.assertIn("error", result)
        self.assertNotIn("data", result)

    def test_widest_columns_that_fit_write_the_last_column(self):
        reload_error = self._export([self._task_row(self.task_a)], ["show_baseline"])["error"]
        for show_baseline in (False, True):
            with self.subTest(show_baseline=show_baseline):
                baseline_columns = GANTT_EXCEL_BASELINE_COLUMN_KEYS if show_baseline else ()
                column_limit = GANTT_EXCEL_MAX_COLUMNS - len(COLUMN_TITLES) - len(baseline_columns)
                # the chart pads the rows' days with a column either side
                widest_row = self._task_row(self.task_a, length=column_limit - 3)
                options = self._options([widest_row], show_baseline=show_baseline)
                self.assertEqual(len(options["columns"]), column_limit)
                sheet = self._sheet([widest_row], options)
                _header_row, titles = self._header(sheet)
                self.assertEqual(len(titles), GANTT_EXCEL_MAX_COLUMNS)
                self.assertEqual(self._labels(sheet)[-1].value, options["columns"][-1]["label"])

                one_column_more = self._task_row(self.task_a, length=column_limit - 2)
                result = self._export([one_column_more], self._options([one_column_more], show_baseline=show_baseline))
                self.assertNotIn("data", result)
                self.assertNotEqual(result["error"], reload_error)
                self.assertNotIn(str(column_limit + 1), result["error"], "the message prints no column count")
                self.assertIn(str(column_limit), result["error"])

    def test_columns_reaching_past_the_day_range_export_its_edge_days(self):
        first_day, last_day = GANTT_EXCEL_DAY_RANGE
        first_month = first_day.replace(day=1)
        first_week = first_day - timedelta(days=first_day.weekday())
        last_month = last_day.replace(day=1)
        last_week = last_day - timedelta(days=last_day.weekday())
        cases = {
            "Day, from the day before the first day": (
                "day",
                first_day,
                [first_day - timedelta(days=1), first_day, first_day + timedelta(days=1)],
            ),
            "Week, from the week before the first day": (
                "week",
                first_day,
                [first_week - timedelta(weeks=1), first_week],
            ),
            "Month, from the month before the first day": (
                "month",
                first_day,
                [
                    (first_month - timedelta(days=1)).replace(day=1),
                    first_month,
                    (first_month + timedelta(days=32)).replace(day=1),
                ],
            ),
            "Day, up to the last ISO day": ("day", last_day, [last_day - timedelta(days=1), last_day, date.max]),
            "Week, the last weeks": ("week", last_day, [last_week - timedelta(weeks=1), last_week]),
            "Month, the last months": (
                "month",
                last_day,
                [(last_month - timedelta(days=1)).replace(day=1), last_month],
            ),
        }
        for case, (scale, day, column_starts) in cases.items():
            with self.subTest(case):
                row = self._task_row(self.task_a, start_day=day.isoformat(), end_day=day.isoformat())
                columns = [time_column(start, str(start.day), str(start.year)) for start in column_starts]
                [written_row] = self._body(self._sheet([row], self._scale_options(scale, columns)))
                filled = {
                    index
                    for index, cell in enumerate(self._time_cells(written_row))
                    if cell.fill.fgColor.rgb == excel_rgb(row["color"])
                }
                self.assertEqual(filled, {1}, "the edge day fills the column holding it")

    def test_rows_without_a_readable_task_return_the_no_tasks_error(self):
        no_rows_error = self._export([])
        group_row = {"kind": "group", "level": 0, "task_id": False, "label": self.user_dev1.name}
        hidden_project = self.Project.create({"name": "Hidden Export", "privacy_visibility": "followers"})
        hidden_task = self.Task.create({"name": "Hidden Task", "project_id": hidden_project.id})
        self.assertFalse(hidden_task.with_user(self.user_dev2)._filtered_access("read"))
        self.assertEqual(self._export([group_row]), no_rows_error, "group rows only")
        self.assertEqual(
            self._export([group_row, self._task_row(hidden_task)], user=self.user_dev2),
            no_rows_error,
            "rows of unreadable tasks only",
        )

    def test_unscheduled_only_export_has_no_time_columns(self):
        undated_task = self.Task.create({"name": "Undated", "project_id": self.project.id})
        unscheduled_row = self._task_row(undated_task, kind="unscheduled", start_day=False, end_day=False, color=False)
        options = self._options([unscheduled_row])
        self.assertEqual(options["columns"], [])
        sheet = self._sheet([unscheduled_row], options)
        _header_row, titles = self._header(sheet)
        self.assertEqual(titles, COLUMN_TITLES)
        self.assertEqual([row[TASK_COLUMN].value for row in self._body(sheet)], ["Unscheduled (1)", undated_task.name])

    def test_row_of_archived_parent_is_exported(self):
        parent_task = self.Task.create({"name": "Archived Parent", "project_id": self.project.id})
        child_task = self.Task.create(
            {
                "name": "Live Child",
                "project_id": self.project.id,
                "parent_id": parent_task.id,
                "planned_date_start": self.now,
                "planned_date_end": self.now + timedelta(days=2),
            },
        )
        parent_task.active = False
        rows = [self._task_row(parent_task), self._task_row(child_task, level=1)]
        body = self._body(self._sheet(rows, user=self.user_dev2))
        self.assertEqual([row[TASK_COLUMN].value for row in body], [parent_task.name, child_task.name])
        self.assertEqual(body[0][KEY_COLUMN].value, parent_task.key)

    def test_week_columns_fill_every_week_a_bar_touches(self):
        week_start, month_start, columns = self._week_columns_around_a_month_start()
        milestone_day = (week_start + timedelta(days=8)).isoformat()
        rows = [
            self._task_row(
                self.task_a,
                start_day=(week_start + timedelta(days=1)).isoformat(),
                end_day=(week_start + timedelta(days=2)).isoformat(),
            ),
            self._task_row(
                self.task_b,
                start_day=(month_start - timedelta(days=1)).isoformat(),
                end_day=(month_start + timedelta(days=1)).isoformat(),
            ),
            self._task_row(self.task_a, start_day=milestone_day, end_day=milestone_day, milestone=True),
        ]
        body = self._body(self._sheet(rows, self._scale_options("week", columns)))
        filled = [
            {
                index
                for index, cell in enumerate(self._time_cells(written_row))
                if cell.fill.fgColor.rgb == excel_rgb(row["color"])
            }
            for row, written_row in zip(rows, body)
        ]
        self.assertEqual(filled, [{1}, {1, 2}, set()], "part of a week, a week across a month's 1st, a milestone")
        diamonds = [
            {index for index, cell in enumerate(self._time_cells(written_row)) if cell.value == "◆"}
            for written_row in body
        ]
        self.assertEqual(diamonds, [set(), set(), {3}], "the milestone in the week holding its day")
        self.assertEqual(
            [self._start_and_end(written_row) for written_row in body],
            [self._planned_days(self.Task.browse(row["task_id"])) for row in rows],
            "Start and End keep the task's exact planned days",
        )

    def test_baseline_marks_every_week_it_touches(self):
        week_start, _month_start, columns = self._week_columns_around_a_month_start()
        row = self._task_row(
            self.task_a,
            start_day=(week_start + timedelta(days=1)).isoformat(),
            end_day=(week_start + timedelta(days=2)).isoformat(),
            baseline_start=(week_start + timedelta(days=1)).isoformat(),
            baseline_end=(week_start + timedelta(days=8)).isoformat(),
        )
        [written_row] = self._body(self._sheet([row], self._scale_options("week", columns, show_baseline=True)))
        baseline_marks = {
            index
            for index, cell in enumerate(self._time_cells(written_row, show_baseline=True))
            if (cell.border.bottom.style, cell.border.bottom.color and cell.border.bottom.color.rgb)
            == ("thick", excel_rgb(GANTT_EXCEL_BASELINE_COLOR))
        }
        self.assertEqual(baseline_marks, {1, 2, 3})

    def test_month_columns_fill_every_month_a_bar_touches(self):
        column_starts = [date(2026, month, 1) for month in (8, 9, 10, 11)]
        columns = [time_column(day, day.strftime("%b"), str(day.year)) for day in column_starts]
        row = self._task_row(
            self.task_a,
            start_day=(column_starts[1] + timedelta(days=14)).isoformat(),
            end_day=(column_starts[2] + timedelta(days=2)).isoformat(),
        )
        [written_row] = self._body(self._sheet([row], self._scale_options("month", columns)))
        filled = {
            index
            for index, cell in enumerate(self._time_cells(written_row))
            if cell.fill.fgColor.rgb == excel_rgb(row["color"])
        }
        self.assertEqual(filled, {1, 2})

    def test_header_groups_the_time_columns_above_their_labels(self):
        week_start, _month_start, columns = self._week_columns_around_a_month_start()
        row = self._task_row(self.task_a, start_day=week_start.isoformat(), end_day=week_start.isoformat())
        sheet = self._sheet([row], self._scale_options("week", columns))
        header_row, titles = self._header(sheet)
        self.assertEqual(titles[: len(COLUMN_TITLES)], COLUMN_TITLES)
        self.assertEqual(
            self._time_cells(titles), [columns[0]["group"], None, columns[2]["group"], None, None], "one per month"
        )
        self.assertEqual(
            [cell.value for cell in self._time_cells(self._labels(sheet))],
            [column["label"] or None for column in columns],
        )

        first_time_column = len(COLUMN_TITLES) + 1
        merged_bounds = {cell_range.bounds for cell_range in sheet.merged_cells.ranges}
        title_bounds = {(column, header_row, column, header_row + 1) for column in range(1, first_time_column)}
        group_bounds = {
            (first_time_column, header_row, first_time_column + 1, header_row),
            (first_time_column + 2, header_row, first_time_column + 4, header_row),
        }
        self.assertEqual(merged_bounds, title_bounds | group_bounds, "titles over both rows, months over their weeks")
        frozen_cell = sheet[sheet.freeze_panes]
        self.assertEqual((frozen_cell.column, frozen_cell.row), (first_time_column, header_row + 2))

    def test_the_column_holding_today_is_highlighted(self):
        today = fields.Date.context_today(self.Project)
        week_start = today - timedelta(days=today.weekday())
        cases = {
            "this week": ([week_start - timedelta(weeks=1), week_start, week_start + timedelta(weeks=1)], [1]),
            "weeks gone by": ([week_start - timedelta(weeks=3), week_start - timedelta(weeks=2)], []),
        }
        for case, (column_starts, today_indexes) in cases.items():
            with self.subTest(case):
                first_day = column_starts[0].isoformat()
                row = self._task_row(self.task_a, start_day=first_day, end_day=first_day)
                sheet = self._sheet([row], self._scale_options("week", week_columns(column_starts)))
                highlighted = [
                    index
                    for index, cell in enumerate(self._time_cells(self._labels(sheet)))
                    if cell.fill.fgColor.rgb == excel_rgb(GANTT_EXCEL_TODAY_COLOR)
                ]
                self.assertEqual(highlighted, today_indexes)

    @freeze_time("2026-11-18 22:00:00")
    def test_the_column_of_today_is_the_day_of_the_reader(self):
        row = self._task_row(self.task_a, start_day="2026-11-18", end_day="2026-11-20")
        labels = self._time_cells(self._labels(self._sheet([row], tz=READER_TZ)))
        today_labels = [cell.value for cell in labels if cell.fill.fgColor.rgb == excel_rgb(GANTT_EXCEL_TODAY_COLOR)]
        self.assertEqual(today_labels, ["19"], "07:00 in Tokyo is already the 19th")

    def test_a_day_in_any_iso_form_is_written(self):
        row = self._task_row(self.task_a, kind="history", start_day="20261116", end_day="2026-W47-3")
        options = self._scale_options("day", day_columns([row]))
        [written_row] = self._body(self._sheet([row], options))
        self.assertEqual(self._start_and_end(written_row), (date(2026, 11, 16), date(2026, 11, 18)))

    def test_last_column_end_closes_the_last_column_at_each_scale(self):
        GanttExcel = self.env["project.gantt.excel"]
        week_start, month_start, _columns = self._week_columns_around_a_month_start()
        week_starts = [week_start - timedelta(weeks=1), week_start]
        day = date(2026, 11, 17)
        month = date(2026, 12, 1)
        cases = {
            "Week, a week holding the next month's 1st ends on that 1st": ("week", week_starts, month_start),
            "Week, a 1st inside a week ends on the next week start": (
                "week",
                week_starts + [month_start],
                week_start + timedelta(weeks=1),
            ),
            "Day, a day ends on the next day": ("day", [day - timedelta(days=1), day], day + timedelta(days=1)),
            "Month, a month ends on the next month's 1st": (
                "month",
                [date(2026, 11, 1), month],
                date(2027, 1, 1),
            ),
        }
        for case, (scale, column_starts, column_end) in cases.items():
            with self.subTest(case):
                self.assertEqual(GanttExcel._last_column_end(column_starts, scale), column_end)

    def test_today_index_is_none_outside_the_columns(self):
        GanttExcel = self.env["project.gantt.excel"]
        week_start, month_start, _columns = self._week_columns_around_a_month_start()
        column_starts = [week_start - timedelta(weeks=1), week_start, month_start]
        column_end = GanttExcel._last_column_end(column_starts, "week")
        cases = {
            "the day before the first column": (column_starts[0] - timedelta(days=1), None),
            "the first day of the first column": (column_starts[0], 0),
            "the last day of the last column": (column_end - timedelta(days=1), len(column_starts) - 1),
            "the end of the last column": (column_end, None),
            "a week after the end of the last column": (column_end + timedelta(weeks=1), None),
        }
        for case, (today, today_index) in cases.items():
            with self.subTest(case):
                self.assertEqual(GanttExcel._today_index(column_starts, "week", today), today_index)

    def test_malformed_input_returns_an_error(self):
        valid_row = self._task_row(self.task_a)
        valid_options = self._options([valid_row])
        row_before_range, row_after_range = (
            dict(valid_row, start_day=day.isoformat(), end_day=day.isoformat())
            for day in (GANTT_EXCEL_DAY_RANGE[0] - timedelta(days=1), GANTT_EXCEL_DAY_RANGE[1] + timedelta(days=1))
        )
        malformed_inputs = {
            "rows not a list": ({"0": valid_row}, valid_options),
            "row not a dict": (["task"], valid_options),
            "row without kind": ([{key: value for key, value in valid_row.items() if key != "kind"}], valid_options),
            "unknown kind": ([dict(valid_row, kind="bar")], valid_options),
            "negative level": ([dict(valid_row, level=-1)], valid_options),
            "non-integer level": ([dict(valid_row, level=1.5)], valid_options),
            "non-ISO day": ([dict(valid_row, start_day="17/11/2026")], valid_options),
            "one-day row before the sheet's first day": ([row_before_range], valid_options),
            "one-day row after the sheet's last day": ([row_after_range], valid_options),
            "non-numeric task id": ([dict(valid_row, task_id="abc")], valid_options),
            "task id past the id range": ([dict(valid_row, task_id=GANTT_EXCEL_MAX_ID + 1)], valid_options),
            "non-string label": ([dict(valid_row, label=["Backend"])], valid_options),
            "options not a dict": ([valid_row], ["show_baseline"]),
            "legend entry not a dict": ([valid_row], dict(valid_options, stage_legend=[self.stage_backlog.name])),
            "legend not a list": ([valid_row], dict(valid_options, stage_legend={"name": self.stage_backlog.name})),
        }
        for case, (rows, options) in malformed_inputs.items():
            with self.subTest(case):
                result = self._export(rows, options)
                self.assertIn("reload", result.get("error", "").lower())
                self.assertNotIn("data", result)

    def test_row_level_is_indented_up_to_the_indent_limit(self):
        level_rows = {
            "the indent limit": self._task_row(self.task_a, level=GANTT_EXCEL_MAX_INDENT),
            "past the indent limit": self._task_row(self.task_a, level=GANTT_EXCEL_MAX_INDENT + 1),
            "no level": {key: value for key, value in self._task_row(self.task_a).items() if key != "level"},
            "level None": self._task_row(self.task_a, level=None),
        }
        body = self._body(self._sheet(list(level_rows.values())))
        self.assertEqual(
            {case: written_row[TASK_COLUMN].alignment.indent for case, written_row in zip(level_rows, body)},
            {
                "the indent limit": GANTT_EXCEL_MAX_INDENT,
                "past the indent limit": GANTT_EXCEL_MAX_INDENT,
                "no level": 0,
                "level None": 0,
            },
        )

    def test_a_row_past_the_indent_limit_widens_the_key_column_as_one_at_the_limit(self):
        key_letter = get_column_letter(KEY_COLUMN + 1)
        flat_width = self._sheet([self._task_row(self.task_a)]).column_dimensions[key_letter].width
        deep_rows = [self._task_row(self.task_a, level=GANTT_EXCEL_MAX_INDENT + 1)]
        deep_width = self._sheet(deep_rows).column_dimensions[key_letter].width
        self.assertAlmostEqual(deep_width - flat_width, GANTT_EXCEL_INDENT_WIDTH * GANTT_EXCEL_MAX_INDENT)

    def test_malformed_columns_ask_for_a_reload(self):
        row = self._task_row(self.task_a)
        valid_options = self._options([row])
        columns = valid_options["columns"]
        reload_error = self._export([row], ["show_baseline"])["error"]
        self.assertIn("reload", reload_error.lower())
        self.assertIn("data", self._export([row], valid_options))
        baseline_row = dict(
            row, baseline_start=(self.today - timedelta(days=5)).isoformat(), baseline_end=row["end_day"]
        )
        malformed_options = {
            "columns missing": {key: value for key, value in valid_options.items() if key != "columns"},
            "columns not a list": dict(valid_options, columns={"0": columns[0]}),
            "no columns for dated rows": dict(valid_options, columns=[]),
            "scale missing": {key: value for key, value in valid_options.items() if key != "scale"},
            "unknown scale": dict(valid_options, scale="quarter"),
            "list scale": dict(valid_options, scale=["day"]),
            "dict scale": dict(valid_options, scale={"day": 3}),
            "column not a dict": dict(valid_options, columns=[columns[0]["start_day"]] + columns[1:]),
            "column without a start day": dict(
                valid_options, columns=[dict(columns[0], start_day=False)] + columns[1:]
            ),
            "non-ISO start day": dict(valid_options, columns=[dict(columns[0], start_day="17/11/2026")] + columns[1:]),
            "start day past the last ISO day": dict(
                valid_options, columns=[dict(columns[0], start_day="%s-01-01" % (date.max.year + 1))] + columns[1:]
            ),
            "non-string label": dict(valid_options, columns=[dict(columns[0], label=1)] + columns[1:]),
            "non-string group": dict(valid_options, columns=[dict(columns[0], group=None)] + columns[1:]),
            "not ascending": dict(valid_options, columns=columns[1:2] + columns[:1] + columns[2:]),
            "a column twice": dict(valid_options, columns=columns[:1] + columns),
            "row day before the first column": dict(valid_options, columns=columns[2:]),
        }
        for case, options in malformed_options.items():
            with self.subTest(case):
                self.assertEqual(self._export([row], options), {"error": reload_error})
        with self.subTest("baseline day before the first column"):
            baseline_options = dict(self._options([baseline_row]), show_baseline=True)
            self.assertEqual(self._export([baseline_row], baseline_options), {"error": reload_error})
            self.assertIn("data", self._export([baseline_row], self._options([baseline_row])), "a hidden baseline")

    def test_rows_beyond_the_cap_return_their_own_error(self):
        group_row = {"kind": "group", "level": 0, "task_id": False, "label": self.user_dev1.name}
        no_tasks_error = self._export([group_row])
        self.assertEqual(self._export([group_row] * GANTT_EXCEL_MAX_ROWS), no_tasks_error, "the cap itself is allowed")
        over_cap = self._export([group_row] * (GANTT_EXCEL_MAX_ROWS + 1))
        self.assertNotEqual(over_cap, no_tasks_error)
        self.assertIn(str(GANTT_EXCEL_MAX_ROWS), over_cap["error"])

    def test_the_file_is_named_after_the_first_project_the_user_can_read(self):
        hidden_project = self.Project.create({"name": "Hidden Plan", "privacy_visibility": "followers"})
        project_first_in_order = self.Project.create({"name": "Alpha Plan"})
        Project = self.Project.with_user(self.user_dev1)
        self.assertFalse(hidden_project.with_user(self.user_dev1).has_access("read"))
        self.assertEqual(
            Project.search([("id", "in", (self.project | project_first_in_order).ids)])[:1], project_first_in_order
        )
        rows = [self._task_row(self.task_a)]
        project_ids = [hidden_project.id, self.project.id, project_first_in_order.id]
        result = Project.export_gantt_excel(project_ids, rows, self._options(rows))
        self.assertEqual(result["filename"], "Gantt_Gantt_Export_Project.xlsx")
