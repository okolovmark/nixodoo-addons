import base64
import io
from datetime import date, datetime
from unittest.mock import patch

import openpyxl

from odoo import Command
from odoo.tests import new_test_user, tagged
from odoo.tools import mute_logger

from .. import gantt_import_file
from .test_auto_schedule import FRI, MON, SAT, THU, TUE, WED, WEEK, AutoScheduleCommon, at

CHART_COLUMNS = ["priority", "assignees", "start", "end", "planned_hours", "stage", "task_type", "tags"]


@tagged("post_install", "-at_install")
class TestGanttImport(AutoScheduleCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.project.write({"is_auto_scheduled": False, "key": "OVN"})
        cls.Project = cls.env["project.project"]
        cls.tag = cls.env["project.tags"].create({"name": "Firmware, beta"})
        cls.task_a.write({"key": "OVN-1", "allocated_hours": 8, "tag_ids": [Command.set(cls.tag.ids)]})
        cls.task_b.key = "OVN-2"

    def _export(self, tasks, project_ids=None, extra_rows=()):
        rows = [
            {
                "kind": "task",
                "level": 0,
                "task_id": task.id,
                "label": "Oven Upgrade | %s" % task.name,
                "start_day": "2027-01-04",
                "end_day": "2027-01-05",
            }
            for task in tasks
        ]
        days = [date(2027, 1, day) for day in range(3, 7)]
        columns = [{"start_day": day.isoformat(), "label": str(day.day), "group": "January 2027"} for day in days]
        options = {
            "scale": "day",
            "columns": columns,
            "chart_columns": CHART_COLUMNS,
            "stage_legend": [{"name": "Backlog", "color": "#5dade2"}],
        }
        result = self.Project.export_gantt_excel(project_ids or self.project.ids, [*extra_rows, *rows], options)
        return openpyxl.load_workbook(io.BytesIO(base64.b64decode(result["data"])))

    def _template(self):
        content = self.Project.get_gantt_import_template()["data"]
        return openpyxl.load_workbook(io.BytesIO(base64.b64decode(content)))

    def _columns(self, sheet):
        header = next(row for row in sheet.iter_rows() if row[0].value == "Key")
        return header[0].row, {cell.value: cell.column for cell in header if cell.value}

    def _set(self, workbook, key, **values):
        sheet = workbook.active
        _header_row, columns = self._columns(sheet)
        row = next(row for row in sheet.iter_rows() if row[0].value == key)[0].row
        for title, value in values.items():
            sheet.cell(row, columns[title.replace("_", " ")]).value = value

    def _add(self, workbook, **values):
        sheet = workbook.active
        _header_row, columns = self._columns(sheet)
        row = sheet.max_row + 1
        for title, value in values.items():
            sheet.cell(row, columns[title.replace("_", " ")]).value = value
        return row

    def _content(self, workbook):
        output = io.BytesIO()
        workbook.save(output)
        return base64.b64encode(output.getvalue()).decode()

    def _preview(self, workbook, project_ids=None, user=None):
        Project = self.Project.with_user(user or self.env.user)
        return Project.preview_gantt_import(project_ids or self.project.ids, self._content(workbook))

    def _import(self, workbook, decisions=None, project_ids=None, user=None):
        Project = self.Project.with_user(user or self.env.user)
        return Project.import_gantt_excel(project_ids or self.project.ids, self._content(workbook), decisions)

    def _messages(self, result):
        return [error["message"] for error in result["errors"]]

    def test_an_export_imported_as_it_is_changes_nothing(self):
        group_row = {"kind": "group", "level": 0, "task_id": False, "label": "Dev One"}
        history_row = {
            "kind": "history",
            "level": 1,
            "task_id": self.task_a.id,
            "label": "Backlog",
            "start_day": "2027-01-04",
            "end_day": "2027-01-05",
        }
        workbook = self._export(self.task_a | self.task_b, extra_rows=[group_row, history_row])
        result = self._import(workbook)
        self.assertEqual((result["created"], result["updated"], result["errors"]), ([], [], []))
        self.assertEqual(result["skipped_count"], 2)
        self.assertEqual(self.task_a.name, "A", "the project the chart puts before a name is no part of it")

    def test_the_cells_a_person_changed_are_written(self):
        workbook = self._export(self.task_a)
        self._set(
            workbook,
            "OVN-1",
            Task="Layout",
            Priority="High",
            Assignees="dev2@test.com, Dev One",
            Start=datetime(2027, 1, 5),
            End=datetime(2027, 1, 7),
            Estimate_h=12.5,
            Stage="In Progress",
            Task_Type="Bug",
            Tags="",
        )
        messages = self.task_a.message_ids
        preview = self._preview(workbook)
        self.assertEqual(self.task_a.name, "A", "a preview writes nothing")
        self.assertEqual(self.task_a.message_ids, messages)
        changes = {change["column"]: (change["old"], change["new"]) for change in preview["updated"][0]["changes"]}
        self.assertEqual(changes["Start"], ("2027-01-04", "2027-01-05"))
        self.assertEqual(changes["Task"], ("A", "Layout"))
        self.assertEqual(set(changes["Assignees"][1].split(", ")), {"Dev One", "Dev Two"}, "names, for the e-mail")
        self.assertFalse(preview["is_imported"])

        self.assertTrue(self._import(workbook)["is_imported"])

        self.assertRecordValues(
            self.task_a,
            [
                {
                    "name": "Layout",
                    "user_ids": (self.user_dev1 | self.user_dev2).ids,
                    "planned_date_start": at(TUE, 9),
                    "planned_date_end": at(THU, 18),
                    "allocated_hours": 12.5,
                    "stage_id": self.stage_in_progress.id,
                    "task_type": "bug",
                    "tag_ids": [],
                }
            ],
        )
        self.assertEqual(self.env["project.gantt.excel"]._chart_cell_values(self.task_a, {})["priority"], "High")

    def test_a_tag_name_with_a_comma_is_one_name(self):
        other_tag = self.env["project.tags"].create({"name": "Urgent"})
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Tags="Firmware, beta, Urgent")
        self._import(workbook)
        self.assertEqual(self.task_a.tag_ids, self.tag | other_tag)

    def test_a_cell_changed_in_odoo_only_is_left_alone(self):
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Task="Layout")
        self.task_a.planned_date_start = at(TUE, 9)
        result = self._import(workbook)
        self.assertEqual([change["column"] for change in result["updated"][0]["changes"]], ["Task"])
        self.assertEqual(self.task_a.planned_date_start, at(TUE, 9))

    def test_a_cell_changed_on_both_sides_waits_for_a_choice(self):
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", End=datetime(2027, 1, 8))
        self.task_a.planned_date_end = at(THU, 18)
        [question] = self._preview(workbook)["questions"]
        self.assertEqual((question["file_value"], question["odoo_value"]), ("2027-01-08", "2027-01-07"))
        self.assertFalse(self._import(workbook)["is_imported"])

        self.task_a.planned_date_end = at(TUE, 18)
        result = self._import(workbook, {question["id"]: "file"})
        self.assertFalse(result["is_imported"], "the choice was made for another value")
        self.assertEqual(result["questions"][0]["odoo_value"], "2027-01-05")

        self.task_a.planned_date_end = at(THU, 18)
        self._import(workbook, {question["id"]: "odoo"})
        self.assertEqual(self.task_a.planned_date_end, at(THU, 18))
        self._import(workbook, {question["id"]: "file"})
        self.assertEqual(self.task_a.planned_date_end, at(FRI, 18))

    def test_a_task_exported_under_each_assignee_is_read_once(self):
        workbook = self._export([self.task_a, self.task_a])
        self._set(workbook, "OVN-1", Task="Layout")
        self.assertTrue(self._import(workbook)["is_imported"])
        self.assertEqual(self.task_a.name, "Layout")

        workbook = self._export([self.task_a, self.task_a])
        rows = [row[0].row for row in workbook.active.iter_rows() if row[0].value == "OVN-1"]
        for row, name in zip(rows, ("One", "Two")):
            workbook.active.cell(row, 2).value = name
        self.assertIn("has another Task", self._messages(self._import(workbook))[0])

    def test_a_copied_row_with_its_key_does_not_overwrite_the_task(self):
        workbook = self._export(self.task_a)
        copy_row = self._add(workbook, Key="OVN-1", Task="Another task")
        [error] = self._import(workbook)["errors"]
        self.assertEqual(error["row"], copy_row)
        self.assertIn("Clear the Key", error["message"])
        self.assertEqual(self.task_a.name, "A")

    def test_an_unchanged_row_of_a_task_that_is_gone_stops_nothing(self):
        archived_task = self._create_task("Old", at(MON, 9), at(MON, 18))
        archived_task.write({"key": "OVN-98", "active": False})
        deleted_task = self._create_task("Gone", at(MON, 9), at(MON, 18))
        deleted_task.key = "OVN-99"
        workbook = self._export(self.task_a | archived_task | deleted_task)
        deleted_task.unlink()
        self._set(workbook, "OVN-1", Task="Layout")
        self.assertTrue(self._import(workbook)["is_imported"])
        self._set(workbook, "OVN-99", Task="Changed")
        self.assertIn("There is no task OVN-99", self._messages(self._import(workbook))[0])

    def test_a_task_without_a_key_is_neither_changed_nor_created_again(self):
        unkeyed_task = self._create_task("Unkeyed", at(MON, 9), at(MON, 18), state="1_done")
        unkeyed_task.key = False
        workbook = self._export(self.task_a | unkeyed_task)
        result = self._import(workbook)
        self.assertEqual((result["created"], result["errors"], result["questions"]), ([], [], []))
        row = next(row for row in workbook.active.iter_rows() if row[1].value == "Unkeyed")[0].row
        _header_row, columns = self._columns(workbook.active)
        workbook.active.cell(row, columns["Stage"]).value = "Done"
        self.assertIn("Unkeyed has no key in Odoo", self._messages(self._import(workbook))[0])

    def test_a_sheet_copied_without_the_hidden_one_asks_about_headings(self):
        group_row = {"kind": "group", "level": 0, "task_id": False, "label": "Dev One"}
        workbook = self._export([self.task_a, self.task_a], extra_rows=[group_row])
        del workbook["gantt_source"]
        self.assertEqual([question["kind"] for question in self._preview(workbook)["questions"]], ["heading"])
        self._set(workbook, "OVN-1", Task="Layout")
        self.assertIn("in more rows", self._messages(self._import(workbook))[0], "its two rows disagree")

    def test_a_removed_column_does_not_make_tasks_of_the_history(self):
        history_row = {
            "kind": "history",
            "level": 1,
            "task_id": self.task_a.id,
            "label": "Backlog",
            "start_day": "2027-01-04",
            "end_day": "2027-01-05",
        }
        workbook = self._export(self.task_a, extra_rows=[history_row])
        _header_row, columns = self._columns(workbook.active)
        for merged_range in list(workbook.active.merged_cells.ranges):
            workbook.active.unmerge_cells(str(merged_range))
        workbook.active.delete_cols(columns["End"])
        result = self._import(workbook)
        self.assertEqual((result["created"], result["errors"], result["questions"]), ([], [], []))

    def test_new_tasks_with_parents_of_the_same_file(self):
        workbook = self._export(self.task_a)
        self._add(workbook, Task="Drill", Parent="Test", Start=datetime(2027, 1, 7), End=datetime(2027, 1, 8))
        self._add(workbook, Task="Test", Parent="OVN-1", Project="OVN - Oven Upgrade", Assignees="Dev Two")
        result = self._import(workbook)
        self.assertEqual([created["name"] for created in result["created"]], ["Drill", "Test"])
        test, drill = (self.env["project.task"].search([("name", "=", name)]) for name in ("Test", "Drill"))
        self.assertEqual((drill.parent_id, test.parent_id, test.project_id), (test, self.task_a, self.project))
        self.assertEqual(self._dates(drill), (at(THU, 9), at(FRI, 18)), "the working day of its people")
        self.assertEqual(test.user_ids, self.user_dev2)
        created = {values["name"]: values for values in result["created"]}
        self.assertEqual((created["Drill"]["start"], created["Test"]["assignees"]), ("2027-01-07", "Dev Two"))

    def test_a_present_task_goes_under_a_new_one_of_the_same_file(self):
        workbook = self._export(self.task_a)
        self._add(workbook, Task="Phase 2")
        self._set(workbook, "OVN-1", Parent="Phase 2")
        self.assertTrue(self._import(workbook)["is_imported"])
        self.assertEqual(self.task_a.parent_id.name, "Phase 2")

    def test_a_parent_and_its_sub_task_change_places(self):
        self.task_b.write({"depend_on_ids": [Command.clear()], "parent_id": self.task_a.id})
        workbook = self._export(self.task_a | self.task_b)
        self._set(workbook, "OVN-1", Parent="OVN-2")
        self.assertIn("would be its own parent", self._messages(self._import(workbook))[0])
        self._set(workbook, "OVN-2", Parent="")
        self.assertTrue(self._import(workbook)["is_imported"])
        self.assertEqual((self.task_a.parent_id, self.task_b.parent_id), (self.task_b, self.Task))

    def test_a_new_task_can_have_the_name_of_its_parent(self):
        self._create_task("Design", False, False)
        workbook = self._export(self.task_a)
        self._add(workbook, Task="Design", Parent="Design")
        result = self._import(workbook)
        self.assertEqual((result["errors"], len(result["created"])), ([], 1))

    def test_the_parent_is_of_the_same_project(self):
        other_project = self.project.copy({"name": "Other"})
        other_task = self._create_task("Elsewhere", False, False, project_id=other_project.id)
        other_task.key = "OTH-99"
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Parent="OTH-99")
        self._add(workbook, Task="New", Parent="OTH-99")
        messages = self._messages(self._preview(workbook))
        self.assertEqual(messages, ["The parent OTH-99 is in another project."] * 2)
        self.assertFalse(other_task.child_ids)

    def test_dates_typed_for_a_task_that_gets_sub_tasks_are_refused(self):
        workbook = self._export(self.task_a)
        parent_row = self._add(workbook, Task="Phase 2", Start=datetime(2027, 1, 4), End=datetime(2027, 1, 5))
        self._add(workbook, Task="Drill", Parent="Phase 2", Start=datetime(2027, 1, 7), End=datetime(2027, 1, 8))
        [error] = self._import(workbook)["errors"]
        self.assertEqual(error["row"], parent_row)
        self.assertIn("come from them", error["message"])

    def test_names_with_signs_of_a_search_are_names(self):
        tags = self.env["project.tags"].create([{"name": "QA-1"}, {"name": "a,b"}, {"name": "beta"}, {"name": "Beta"}])
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Tags="QA_1")
        self.assertIn("“QA_1” is not known", self._messages(self._import(workbook))[0])
        self._set(workbook, "OVN-1", Tags="a,b, Beta")
        self._import(workbook)
        self.assertEqual(self.task_a.tag_ids, tags[1] | tags[3])

    def test_a_number_typed_as_a_name_or_as_text_reads_as_it_looks(self):
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Estimate_h="8")
        self.assertEqual(self._preview(workbook)["updated"], [], "8 as a text is the 8 of the export")
        self._set(workbook, "OVN-1", Task=2027, Start=46392)
        self._import(workbook)
        self.assertEqual(self.task_a.name, "2027")
        self.assertEqual(self.task_a.planned_date_start, at(TUE, 9), "a day in a cell without a date format")

    def test_an_archived_assignee_stays_when_another_is_added(self):
        self.task_a.user_ids = self.user_dev2
        self.user_dev2.active = False
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Assignees="Dev Two, Dev One")
        self.assertEqual(self._messages(self._import(workbook)), [])
        assignees = self.task_a.with_context(active_test=False).user_ids
        self.assertEqual(assignees, self.user_dev1 | self.user_dev2)

    def test_cells_that_would_read_as_empty_are_refused(self):
        workbook = self._export(self.task_a | self.task_b)
        sheet = workbook.active
        _header_row, columns = self._columns(sheet)
        rows = [row[0].row for row in sheet.iter_rows() if row[0].value in ("OVN-1", "OVN-2")]
        sheet.merge_cells(
            start_row=rows[0], end_row=rows[1], start_column=columns["Assignees"], end_column=columns["Assignees"]
        )
        self._set(workbook, "OVN-1", End="=F1+1")
        messages = " ".join(self._messages(self._import(workbook)))
        self.assertIn("are merged", messages)
        self.assertIn("End: the formula has no saved result", messages)
        self.assertEqual(self.task_b.user_ids, self.user_dev1)

    def test_a_date_keeps_the_day_of_the_reader(self):
        self.env.user.tz = "Europe/Paris"
        self.employee_dev1.tz = "America/Los_Angeles"
        workbook = self._template()
        days = {"Start": datetime(2027, 1, 5), "End": datetime(2027, 1, 6)}
        self._add(workbook, Task="Far", Assignees="Dev One", **days)
        Project = self.Project.with_context(tz="Europe/Paris")
        [created] = Project.import_gantt_excel(self.project.ids, self._content(workbook), {})["created"]
        self.assertEqual((created["start"], created["end"]), ("2027-01-05", "2027-01-06"))

    def test_a_date_for_who_has_no_fixed_hours_is_a_day_from_9_to_18(self):
        self.employee_dev1.resource_calendar_id = self.env["resource.calendar"].create(
            {"name": "Free", "calendar_type": "undefined", "hours_per_day": 0, "hours_per_week": 0}
        )
        workbook = self._template()
        days = {"Start": datetime(2027, 1, 9), "End": datetime(2027, 1, 9)}
        self._add(workbook, Task="Free", Assignees="Dev One", **days)
        self._import(workbook)
        task = self.env["project.task"].search([("name", "=", "Free")])
        self.assertEqual(self._dates(task), (at(SAT, 9), at(SAT, 18)))

    def test_a_refusal_of_the_database_names_its_row(self):
        self.task_a.write({"recurring_task": True, "repeat_interval": 1, "repeat_unit": "week"})
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Parent="OVN-2")
        with mute_logger("odoo.sql_db"):
            [error] = self._import(workbook)["errors"]
        self.assertTrue(error["row"] and error["message"])
        self.assertFalse(self.task_a.parent_id)

    def test_a_preview_reaches_nobody_and_takes_no_key(self):
        sequence = self.project.task_key_sequence_id
        next_number = sequence.number_next_actual
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Task="Layout")
        self._add(workbook, Task="Drill", Assignees="Dev Two")
        calls = []

        def write_and_tell(task, vals):
            task.env.cr.postcommit.add(lambda: calls.append("webhook"))
            task.message_post(body="Changed", partner_ids=self.user_dev2.partner_id.ids)
            return write(task, vals)

        write = type(self.Task).write
        MailThread = type(self.env["mail.thread"])
        with (
            patch.object(type(self.Task), "write", write_and_tell),
            patch.object(
                MailThread, "_notify_thread", autospec=True, side_effect=lambda *args, **kwargs: calls.append("sent")
            ),
        ):
            preview = self._preview(workbook)
        self.env.cr.postcommit.run()
        self.assertEqual(len(preview["created"]), 1)
        self.assertEqual(calls, [])
        self.assertEqual(sequence.number_next_actual, next_number)

    def test_columns_that_are_not_read_are_named(self):
        workbook = openpyxl.Workbook()
        workbook.active.append(["Key", "Cost center", "Task", "Estimate", "Remarks"])
        workbook.active.append([None, "R&D", "Calibrate", 3, "later"])
        result = self._import(workbook)
        self.assertEqual(result["ignored_columns"], ["Cost center"])
        self.assertEqual(self.env["project.task"].search([("name", "=", "Calibrate")]).allocated_hours, 3)

    def test_the_template_makes_tasks_and_a_second_import_asks(self):
        workbook = self._template()
        self._add(workbook, Task="Calibrate", Estimate_h=3)
        self.assertTrue(self._import(workbook)["is_imported"])
        calibrate = self.env["project.task"].search([("name", "=", "Calibrate")])
        self.assertEqual((calibrate.project_id, calibrate.allocated_hours), (self.project, 3))
        self.assertFalse(calibrate.user_ids, "not assigned to who imports")

        [question] = self._preview(workbook)["questions"]
        self.assertEqual(question["kind"], "lookalike")
        self._import(workbook, {question["id"]: "skip"})
        self.assertEqual(self.env["project.task"].search_count([("name", "=", "Calibrate")]), 1)
        self._import(workbook, {question["id"]: "create"})
        self.assertEqual(self.env["project.task"].search_count([("name", "=", "Calibrate")]), 2)

    def test_errors_name_their_rows_and_nothing_is_imported(self):
        new_test_user(self.env, login="second_dev_two", name="Dev Two")
        plain_task = self._create_task("Parent", False, False)
        plain_task.key = "OVN-3"
        self._create_task("Sub", at(MON, 9), at(MON, 18), parent_id=plain_task.id)
        cases = {
            "fits several people. Use the e-mail": {"Assignees": "Dev One, Dev Two"},
            "“Nobody” is not known": {"Assignees": "Nobody"},
            "“Shipping” is not known": {"Stage": "Shipping"},
            "“Urgent” is not known": {"Tags": "Urgent"},
            "“Someday” is no date": {"Start": "Someday"},
            "“many” is no number": {"Estimate_h": "many"},
            "A task keeps a name": {"Task": ""},
            "A task keeps a stage": {"Stage": ""},
            "A task keeps a priority": {"Priority": ""},
            "Move a task to another project in Odoo": {"Project": "Test AI-driven Project"},
            "The end date must be after the start date": {"End": datetime(2027, 1, 1)},
        }
        for message, values in cases.items():
            with self.subTest(message):
                workbook = self._export(self.task_a | self.task_b)
                self._set(workbook, "OVN-1", **values)
                self._set(workbook, "OVN-2", Task="Changed")
                row = next(row for row in workbook.active.iter_rows() if row[0].value == "OVN-1")[0].row
                result = self._import(workbook)
                for errors in (self._preview(workbook)["errors"], result["errors"]):
                    self.assertEqual([error["row"] for error in errors], [row])
                    self.assertIn(message, errors[0]["message"])
                self.assertFalse(result["is_imported"])
                self.assertEqual(self.task_b.name, "B")

        workbook = self._export(plain_task)
        self._set(workbook, "OVN-3", End=datetime(2027, 1, 8))
        self.assertIn("come from its sub-tasks", self._messages(self._import(workbook))[0])

    def test_rows_that_cannot_be_new_tasks(self):
        workbook = self._export(self.task_a)
        unknown = self._add(workbook, Key="OVN-99", Task="Unknown")
        unnamed = self._add(workbook, Stage="Backlog")
        first = self._add(workbook, Task="Hen", Parent="Egg")
        second = self._add(workbook, Task="Egg", Parent="Hen")
        self.assertFalse(self._import(workbook)["is_imported"])
        errors = {error["row"]: error["message"] for error in self._preview(workbook)["errors"]}
        self.assertIn("There is no task OVN-99", errors[unknown])
        self.assertIn("needs a name", errors[unnamed])
        self.assertEqual({row for row in errors if "each other's parents" in errors[row]}, {first, second})

    def test_a_new_task_names_its_project_when_the_chart_shows_several(self):
        workbook = self._template()
        self._add(workbook, Task="Calibrate")
        projects = self.project | self.project_plain
        self.assertIn("Name the project", self._messages(self._import(workbook, project_ids=projects.ids))[0])

    def test_who_may_import(self):
        lead = new_test_user(self.env, login="lead", groups="project.group_project_user")
        member = new_test_user(self.env, login="member", groups="project.group_project_user")
        manager = new_test_user(self.env, login="administrator", groups="project.group_project_manager")
        self.project.user_id = lead
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Task="Layout")
        for user, may_import in ((lead, True), (member, False), (manager, True)):
            with self.subTest(user.login):
                payload = self.Project.with_user(user).get_gantt_chart_data(project_ids=self.project.ids)
                self.assertEqual(payload["can_import"], may_import)
                preview = self._preview(workbook, user=user)
                if may_import:
                    self.assertEqual((preview["errors"], len(preview["updated"])), ([], 1))
                else:
                    self.assertIn("Only who manages a project", preview["error"])

        self.project.write(
            {
                "user_id": False,
                "access_mode": "public",
                "member_ids": [
                    Command.create({"user_id": member.id, "role": "admin"}),
                    Command.create({"user_id": lead.id, "role": "editor"}),
                ],
            }
        )
        for user, may_import in ((member, True), (lead, False)):
            with self.subTest("Public", user=user.login):
                payload = self.Project.with_user(user).get_gantt_chart_data(project_ids=self.project.ids)
                self.assertEqual(payload["can_import"], may_import)
                self.assertEqual("error" not in self._preview(workbook, user=user), may_import)

    def test_a_row_of_a_project_the_user_does_not_manage(self):
        self.project_plain.user_id = self.user_dev1
        self.project.user_id = False
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Task="Layout")
        projects = self.project | self.project_plain
        messages = self._messages(self._preview(workbook, project_ids=projects.ids, user=self.user_dev1))
        self.assertEqual(messages, ["You do not manage the project of OVN-1."])

    def test_a_task_of_a_project_hidden_from_the_user_is_not_named(self):
        hidden_project = self.env["project.project"].create({"name": "Hidden", "privacy_visibility": "followers"})
        hidden_task = self._create_task("Secret", False, False, users=self.user_dev2, project_id=hidden_project.id)
        hidden_task.key = "HID-1"
        workbook = self._template()
        self._add(workbook, Key="HID-1", Task="Renamed")
        self.project.user_id = self.user_dev1
        result = self._import(workbook, user=self.user_dev1)
        self.assertEqual(self._messages(result), ["There is no task HID-1, or you may not read it."])

    def test_dependent_tasks_move_after_the_import(self):
        self.project.is_auto_scheduled = True
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", End=datetime(2027, 1, 8))
        self.assertEqual(self._preview(workbook)["moved_count"], 1)
        self.assertEqual(self.task_b.planned_date_start, at(THU, 9))
        self._import(workbook)
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))

        workbook = self._export(self.task_b)
        self._set(workbook, "OVN-2", Start=datetime(2027, 1, 13), End=datetime(2027, 1, 14))
        self._import(workbook)
        self.assertEqual(self.task_b.planned_not_before, at(WED + WEEK, 9), "a start by a file is one by hand")

        self._set(workbook, "OVN-2", Start=datetime(2027, 1, 4), End=datetime(2027, 1, 5))
        [question, _end_question] = self._preview(workbook)["questions"]
        self.assertEqual(question["file_value"], "2027-01-04")
        workbook = self._export(self.task_b)
        self._set(workbook, "OVN-2", Start=datetime(2027, 1, 4), End=datetime(2027, 1, 5))
        changes = {change["column"]: change["new"] for change in self._preview(workbook)["updated"][0]["changes"]}
        self.assertEqual(changes["Start"], "2027-01-11", "the day it gets: the task before it ends on Friday")

    def test_the_followers_move_once_for_the_whole_file(self):
        self.project.is_auto_scheduled = True
        task_c = self._create_task("C", at(MON, 9), at(MON, 18))
        task_c.key = "OVN-3"
        self.task_b.depend_on_ids = [Command.link(task_c.id)]
        workbook = self._export(self.task_a | task_c)
        self._set(workbook, "OVN-1", End=datetime(2027, 1, 7))
        self._set(workbook, "OVN-3", End=datetime(2027, 1, 8))
        self._import(workbook)
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))
        notes = self.task_b.message_ids.filtered(lambda message: "Auto-scheduling" in message.body)
        self.assertEqual(len(notes), 1)

    def test_files_that_cannot_be_read(self):
        for content in ("", "bm90IGEgZmlsZQ==", "%%%"):
            with self.subTest(content):
                self.assertIn("cannot be read", self.Project.preview_gantt_import(self.project.ids, content)["error"])
        workbook = openpyxl.Workbook()
        workbook.active.append(["Name", "Date"])
        self.assertIn("no header row", self._preview(workbook)["error"])

    def test_files_that_are_too_large(self):
        workbook = self._template()
        for number in range(3):
            self._add(workbook, Task="Task %s" % number)
        for limit, message in (
            ("IMPORT_MAX_TASKS", "more than 2 tasks"),
            ("IMPORT_MAX_ROWS", "more than 2 rows"),
            ("IMPORT_MAX_BYTES", "larger than 10 MB"),
            ("IMPORT_MAX_UNPACKED_BYTES", "too large"),
        ):
            with self.subTest(limit), patch.object(gantt_import_file, limit, 2):
                self.assertIn(message, self._preview(workbook)["error"])

    def test_a_cell_with_too_many_names(self):
        workbook = self._export(self.task_a)
        self._set(workbook, "OVN-1", Tags="," * 60)
        self.assertIn("more than 50 names", self._messages(self._preview(workbook))[0])
