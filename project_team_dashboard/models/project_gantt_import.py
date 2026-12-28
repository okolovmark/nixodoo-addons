from collections import defaultdict
from datetime import UTC, date, datetime

import psycopg2

from odoo import Command, api, models
from odoo.exceptions import UserError
from odoo.tools.sql import escape_like_value

from ..gantt_import_file import (
    DAY_COLUMN_KEYS,
    HEADING_COLUMN_KEYS,
    IMPORT_COLUMN_KEYS,
    GanttImportFile,
    ImportFileError,
)
from ..work_time import WorkTimes
from .project_gantt_excel import GANTT_EXCEL_SOURCE_SHEET

SELECTION_FIELDS = {"priority": "priority_level", "task_type": "task_type"}
DAY_FIELDS = {"start": "planned_date_start", "end": "planned_date_end"}
IMPORT_YEARS = range(1970, 2200)
IMPORT_MAX_NAMES = 50
# A trial is undone, but not what left the database: messages, and the numbers a sequence gave.
TRIAL_CONTEXT = {
    "is_gantt_import_trial": True,
    "is_task_key_off": True,
    "tracking_disable": True,
    "mail_create_nolog": True,
    "mail_create_nosubscribe": True,
    "mail_auto_subscribe_no_notify": True,
}


class ProjectTask(models.Model):
    _inherit = "project.task"

    def _notify_thread(self, message, **kwargs):
        """A trial of an import reaches nobody: a text message or a push would leave before it is undone."""
        if self.env.context.get("is_gantt_import_trial"):
            return []
        return super()._notify_thread(message, **kwargs)


class ProjectGanttImport(models.AbstractModel):
    """Reads an Excel file laid out as the Gantt export, tells what it changes, and changes it."""

    _name = "project.gantt.import"
    _description = "Gantt Excel Import"

    @api.model
    def _run(self, project_ids, file_content, decisions, is_trial):
        """Import the file, or try it and undo it: {error} for a file that cannot be read, else
        {errors, questions, created, updated, ignored_columns, skipped_count, moved_count, is_imported}.
        Nothing stays written with an error, a question without a decision, or on a trial.

        :param decisions: by the id of a question, the choice of the user: "file" or "odoo" for a cell
            changed on both sides, "create" or "skip" for a row that may be no new task
        """
        projects = self.env["project.project"].search([("id", "in", project_ids)])
        # before the file is read: reading one costs the server more than sending it
        if not any(project._is_managed_by_user() for project in projects):
            return {"error": self.env._("Only who manages a project of the chart can import tasks.")}
        try:
            file = GanttImportFile(self.env["project.gantt.excel"], GANTT_EXCEL_SOURCE_SHEET, file_content)
        except ImportFileError as error:
            return {"error": str(error)}
        plan = _Plan(self.with_context(**TRIAL_CONTEXT) if is_trial else self, projects, file, decisions)
        plan.read()
        is_imported = False
        if is_trial or not (plan.errors or plan.open_questions):
            savepoint = self.env.cr.savepoint()
            try:
                plan.apply()
                is_imported = not (is_trial or plan.errors)
            finally:
                savepoint.close(rollback=not is_imported)
            if not is_imported:
                # what was undone must not leave with the commit, as the call of an automation would; the
                # import is the whole request, so nothing else waits there
                self.env.cr.postcommit.clear()
        return {**plan.get_result(), "is_imported": is_imported}


class _Plan:
    """What one file changes: read first, then applied task by task, each error with its row."""

    def __init__(self, gantt_import, projects, file, decisions):
        self.env = gantt_import.env
        self.GanttExcel = self.env["project.gantt.excel"]
        self.chart_projects = projects.with_env(self.env)
        self.file = file
        self.decisions = decisions or {}
        self.titles = self.GanttExcel._column_titles()
        self.work_times = WorkTimes()
        self.Task = self.env["project.task"].with_context(
            is_auto_schedule_delayed=True, schedule_work_times=self.work_times
        )
        self.found_records = {}
        self.errors = []
        self.questions = []
        self.updates = []
        self.new_tasks = []
        self.skipped_count = 0
        self.moved_count = 0
        # the dates of the tasks above the changed ones, which follow them
        self.former_dates = {}

    @property
    def open_questions(self):
        return [question for question in self.questions if question["id"] not in self.decisions]

    def get_result(self):
        return {
            "errors": sorted(self.errors, key=lambda error: error["row"]),
            "questions": self.questions,
            "created": [
                {"row": new_task["row"], "name": new_task["cells"]["task"], "project": new_task["project"].name}
                | {key: new_task["cells"].get(key, "") for key in ("assignees", "start", "end")}
                for new_task in self.new_tasks
            ],
            "updated": [
                {
                    "row": update["row"],
                    "name": update["name"],
                    "changes": [
                        {"column": self.titles[key], "old": update["present"][key], "new": text}
                        for key, text in update["cells"].items()
                    ],
                }
                for update in self.updates
            ],
            "ignored_columns": self.file.ignored_titles,
            "skipped_count": self.skipped_count,
            "moved_count": self.moved_count,
        }

    def add_error(self, row, message):
        self.errors.append({"row": row, "message": message})

    # Reading

    def read(self):
        for row, message in self.file.errors:
            self.add_error(row, message)
        rows_by_key = defaultdict(list)
        new_rows = []
        for number, cells in self.file.rows:
            if cells["key"]:
                rows_by_key[cells["key"]].append((number, cells))
            else:
                new_rows.append((number, cells))
        for key, key_rows in list(rows_by_key.items()):
            # a row nobody changed is not looked up: its task may be gone since the export
            if key in self.file.source and not any(self.get_edits(key, cells) for _number, cells in key_rows):
                self.skipped_count += 1
                del rows_by_key[key]
        # an archived parent is in the chart, above its sub-tasks
        Task = self.env["project.task"].with_context(active_test=False)
        tasks_by_key = {task.key: task for task in Task.search([("key", "in", list(rows_by_key))])}
        for key, key_rows in rows_by_key.items():
            if key in tasks_by_key:
                self.read_task(tasks_by_key[key].with_env(self.env), key_rows)
            else:
                self.add_error(key_rows[0][0], self.env._("There is no task %s, or you may not read it.", key))
        for number, cells in new_rows:
            self.read_new_task(number, cells)

    def get_edits(self, key, cells, present=None):
        """The cells that differ from the export, or from Odoo for a file without its hidden sheet."""
        source = self.file.source.get(key) or present
        return {
            column_key: cells[column_key]
            for column_key in IMPORT_COLUMN_KEYS
            if column_key in cells and cells[column_key] != (source.get(column_key) or "")
        }

    def read_task(self, task, key_rows):
        number, first_cells = key_rows[0]
        present = self.get_present_cells(task)
        source = self.file.source.get(task.key)
        if len(key_rows) > max(self.file.source_counts[task.key], 1) and any(
            cells != first_cells for _number, cells in key_rows
        ):
            message = self.env._(
                "%s is in more rows than the export wrote. Clear the Key of a row that is a new task.", task.key
            )
            self.add_error(key_rows[-1][0], message)
            return
        edits = {}
        # grouped by user, a task stands under each of its assignees
        for row_number, cells in key_rows:
            for key, text in self.get_edits(task.key, cells, present).items():
                if edits.setdefault(key, text) != text:
                    message = self.env._(
                        "%(task)s has another %(column)s in row %(row)s.",
                        task=task.key,
                        column=self.titles[key],
                        row=number,
                    )
                    self.add_error(row_number, message)
        changes = {}
        for key, text in edits.items():
            if text == present[key]:
                continue
            if source and present[key] != source.get(key, ""):
                # the value in Odoo is part of the id: another change of it is another question
                question_id = f"conflict:{task.id}:{key}:{present[key]}"
                self.questions.append(
                    {
                        "id": question_id,
                        "row": number,
                        "kind": "conflict",
                        "task": task.display_name,
                        "column": self.titles[key],
                        "file_value": text,
                        "odoo_value": present[key],
                    }
                )
                if self.decisions.get(question_id) != "file":
                    continue
            changes[key] = text
        if not changes:
            self.skipped_count += 1
            return
        if not task.project_id or not task.project_id._is_managed_by_user():
            self.add_error(number, self.env._("You do not manage the project of %s.", task.key))
            return
        self.updates.append(
            {"row": number, "task": task, "name": task.display_name, "cells": changes, "present": present}
        )

    def get_present_cells(self, task):
        days = dict.fromkeys(("start_day", "end_day", "baseline_start", "baseline_end"))
        values = {**self.GanttExcel._chart_cell_values(task, days), **self.GanttExcel._task_cell_values(task, {})}
        return {key: self.GanttExcel._cell_text(key, values[key]) for key in IMPORT_COLUMN_KEYS}

    def read_new_task(self, number, cells):
        if not cells["task"]:
            self.add_error(number, self.env._("A new task needs a name."))
            return
        project = self.find_project(number, cells.get("project"))
        if not project:
            return
        if not project._is_managed_by_user():
            self.add_error(number, self.env._("You do not manage the project %s.", project.name))
            return
        kind = None
        if self.is_like_open_task(cells, project):
            kind = "lookalike"
        elif not self.file.is_exported and not any(
            text for key, text in cells.items() if key not in HEADING_COLUMN_KEYS
        ):
            # without the hidden sheet nothing tells a new task from the heading of a group
            kind = "heading"
        if kind:
            question_id = f"{kind}:{number}"
            self.questions.append(
                {"id": question_id, "row": number, "kind": kind, "task": cells["task"], "project": project.name}
            )
            if self.decisions.get(question_id) != "create":
                self.skipped_count += 1
                return
        self.new_tasks.append({"row": number, "cells": cells, "project": project, "task": None})

    def find_project(self, number, text):
        if not text:
            if len(self.chart_projects) == 1:
                return self.chart_projects
            self.add_error(number, self.env._("Name the project of the new task: the chart shows several."))
            return None

        def search(name):
            Project = self.env["project.project"]
            pattern = escape_like_value(name)
            projects = Project.search(["|", ("key", "=ilike", pattern), ("name", "=ilike", pattern)])
            if projects:
                return projects
            # as the export writes it: "KEY - Name"
            projects = Project.search([("key", "=", name.partition(" - ")[0])])
            return projects.filtered(lambda project: Project._get_project_label(project) == name)

        return self.pick_one(number, "project", text, self.find_once("project", text, search))

    def find_once(self, column_key, name, search):
        """The records search finds for name, looked up once for the whole file. A name written exactly
        so goes before one in other letters."""
        cache_key = (column_key, name)
        if cache_key not in self.found_records:
            records = search(name)
            exact_records = records.filtered(lambda record: record.display_name == name or record.name == name)
            self.found_records[cache_key] = exact_records if len(records) > 1 and exact_records else records
        return self.found_records[cache_key]

    def is_like_open_task(self, cells, project):
        tasks = self.env["project.task"].search(
            [("name", "=", cells["task"]), ("project_id", "=", project.id), ("is_closed", "=", False)]
        )
        parent_text = cells.get("parent") or ""
        # sudo: who reads a task reads the name of its parent, as in the export
        parents = [task.sudo().parent_id for task in tasks]
        return any(parent_text in ((parent.key, parent.name) if parent else ("",)) for parent in parents)

    def pick_one(self, row, column_key, text, records):
        if len(records) == 1:
            return records
        column = self.titles[column_key]
        if records and column_key == "assignees":
            message = self.env._(
                "%(column)s: “%(text)s” fits several people. Use the e-mail.", column=column, text=text
            )
        elif records:
            message = self.env._("%(column)s: “%(text)s” fits several.", column=column, text=text)
        else:
            message = self.env._("%(column)s: “%(text)s” is not known.", column=column, text=text)
        self.add_error(row, message)
        return None

    # Applying

    def apply(self):
        """Create the new tasks, parents first, then change the others, their parents last: a new task can
        be the parent of a present one."""
        for new_task in self.get_new_tasks_in_order():
            self.create_task(new_task)
        moved_updates = []
        for update in self.updates:
            cells = {key: text for key, text in update["cells"].items() if key != "parent"}
            vals = self.get_vals(update["row"], cells, update["task"].project_id, update["task"])
            if vals:
                self.remember_dates(update["task"])
                self.write_task(update, vals)
            if "parent" in update["cells"]:
                parent = self.find_parent(update["row"], update["cells"]["parent"], update["task"])
                if parent is not None:
                    moved_updates.append((update, parent))
        self.move_under_parents(moved_updates)
        self.check_dates_of_parents()
        if not self.errors:
            self.schedule()
            self.read_results()

    def create_task(self, new_task):
        cells = {key: text for key, text in new_task["cells"].items() if key != "parent"}
        vals = self.get_vals(new_task["row"], cells, new_task["project"], None)
        parent = self.find_parent(new_task["row"], new_task["cells"].get("parent"), self.Task, new_task)
        if vals is None or parent is None:
            return
        # core assigns a task made without assignees to who makes it
        vals = {"user_ids": [Command.clear()], **vals, "project_id": new_task["project"].id, "parent_id": parent.id}
        self.remember_dates(parent)
        new_task["task"] = self.try_row(new_task["row"], lambda: self.Task.create(vals))

    def write_task(self, update, vals):
        task = update["task"].with_env(self.Task.env)
        return self.try_row(update["row"], lambda: task.write(vals))

    def try_row(self, row, change):
        try:
            with self.env.cr.savepoint():
                result = change()
                self.env.flush_all()
                return result
        except UserError as error:
            self.add_error(row, str(error))
        except psycopg2.IntegrityError as error:
            self.add_error(row, self.env["project.task"]._sql_error_to_message(error))
        return None

    def get_new_tasks_in_order(self):
        """The new tasks, each after the new one it names as its parent."""

        def names_new_parent(new_task, others):
            parent_name = new_task["cells"].get("parent")
            return any(
                other is not new_task
                and other["cells"]["task"] == parent_name
                and other["project"] == new_task["project"]
                for other in others
            )

        waiting = list(self.new_tasks)
        while waiting:
            ready = [new_task for new_task in waiting if not names_new_parent(new_task, waiting)]
            if not ready:
                for new_task in waiting:
                    self.add_error(new_task["row"], self.env._("The tasks of the file are each other's parents."))
                return
            waiting = [new_task for new_task in waiting if new_task not in ready]
            yield from ready

    def move_under_parents(self, moved_updates):
        """Give tasks their new parents, from the top down: a task and its sub-task can change places."""
        while moved_updates:
            ready = [
                (update, parent) for update, parent in moved_updates if update["task"] not in self.with_parents(parent)
            ]
            if not ready:
                for update, _parent in moved_updates:
                    self.add_error(update["row"], self.env._("%s would be its own parent.", update["name"]))
                return
            for update, parent in ready:
                self.remember_dates(update["task"])
                self.remember_dates(parent)
                self.write_task(update, {"parent_id": parent.id})
                moved_updates.remove((update, parent))

    def with_parents(self, task):
        """task and the tasks above it. sudo: a parent the user cannot read is one all the same."""
        task = task.sudo()
        tasks = task
        while task := task.parent_id - tasks:
            tasks |= task
        return tasks

    def remember_dates(self, task):
        for above_task in self.with_parents(task):
            dates = (above_task.planned_date_start, above_task.planned_date_end)
            self.former_dates.setdefault(above_task, dates)

    def check_dates_of_parents(self):
        """The dates of a task with sub-tasks are theirs: the ones typed for it would be lost."""
        for change in (*self.new_tasks, *self.updates):
            has_dates = any(change["cells"].get(key) for key in DAY_COLUMN_KEYS)
            if has_dates and change["task"] and change["task"].is_planned_from_subtasks:
                message = self.env._("The dates of a task with sub-tasks come from them. Leave Start and End as is.")
                self.add_error(change["row"], message)

    def schedule(self):
        changed_tasks = self.env["project.task"].browse(
            change["task"].id for change in (*self.new_tasks, *self.updates)
        )
        # the tasks that wait for a parent follow what its sub-tasks give it now
        related_tasks = changed_tasks | self.env["project.task"].browse(task.id for task in self.former_dates)
        moved_tasks = {task.id for task in related_tasks._auto_schedule()}
        moved_tasks |= {
            task.id
            for task, dates in self.former_dates.items()
            if (task.planned_date_start, task.planned_date_end) != dates
        }
        self.moved_count = len(moved_tasks - set(changed_tasks.ids))

    def read_results(self):
        """Tell what the tasks became, which is not always what the file says: a task in a project
        scheduled automatically starts after the ones it waits for."""
        for new_task in self.new_tasks:
            new_task["cells"] = self.get_present_cells(new_task["task"])
        for update in self.updates:
            cells = self.get_present_cells(update["task"])
            update["cells"] = {key: text for key, text in cells.items() if text != update["present"][key]}

    def get_vals(self, row, cells, project, task):
        """The values of the fields the cells name, or None with the errors noted."""
        error_count = len(self.errors)
        vals = {}
        users = task.user_ids if task else self.env["res.users"]
        if "assignees" in cells:
            users = self.find_users(row, cells["assignees"], users)
            vals["user_ids"] = [Command.set(users.ids)]
        for key, text in cells.items():
            if key == "task":
                if text:
                    vals["name"] = text
                else:
                    self.add_error(row, self.env._("A task keeps a name."))
            elif key == "project" and task:
                self.add_error(row, self.env._("Move a task to another project in Odoo, not by a file."))
            elif key in SELECTION_FIELDS:
                if text or key != "priority":
                    vals[SELECTION_FIELDS[key]] = self.find_selection(row, key, text) if text else False
                elif task:
                    self.add_error(row, self.env._("A task keeps a priority."))
            elif key == "stage":
                if text:
                    stages = self.find_stages(project, text)
                    vals["stage_id"] = (self.pick_one(row, key, text, stages) or stages[:0]).id
                elif task:
                    self.add_error(row, self.env._("A task keeps a stage."))
            elif key == "tags":
                vals["tag_ids"] = [Command.set(self.find_tags(row, text).ids)]
            elif key == "planned_hours":
                vals["allocated_hours"] = self.read_hours(row, text)
            elif key in DAY_FIELDS:
                vals[DAY_FIELDS[key]] = self.read_day(row, key, text, users, project, task)
        if task is None:
            vals = {name: value for name, value in vals.items() if value not in (False, None)}
        return None if len(self.errors) > error_count else vals

    def find_stages(self, project, text):
        stages = project.type_ids.filtered(lambda stage: stage.name.lower() == text.lower())
        return stages.filtered(lambda stage: stage.name == text) or stages

    def find_users(self, row, text, present_users):
        """The people of a list of names. One who is assigned already is found though archived or of the
        portal."""

        def search(name):
            pattern = escape_like_value(name)
            return self.env["res.users"].search(
                [
                    ("share", "=", False),
                    "|",
                    "|",
                    ("name", "=ilike", pattern),
                    ("login", "=ilike", pattern),
                    ("email", "=ilike", pattern),
                ]
            )

        def find(name):
            return present_users.filtered(lambda user: user.name == name) or self.find_once("assignees", name, search)

        return self.find_named(row, "assignees", text, find, self.env["res.users"])

    def find_tags(self, row, text):
        Tag = self.env["project.tags"]

        def find(name):
            return self.find_once("tags", name, lambda tag: Tag.search([("name", "=ilike", escape_like_value(tag))]))

        return self.find_named(row, "tags", text, find, Tag)

    def find_named(self, row, column_key, text, find, records):
        """The records of a list of names set apart by commas; a name may hold a comma itself."""
        parts = text.split(",") if text else []
        if len(parts) > IMPORT_MAX_NAMES:
            message = self.env._(
                "%(column)s: more than %(limit)s names.", column=self.titles[column_key], limit=IMPORT_MAX_NAMES
            )
            self.add_error(row, message)
            return records
        while parts:
            for length in range(len(parts), 0, -1):
                name = ",".join(parts[:length]).strip()
                found = find(name) if name else ()
                if found or length == 1:
                    break
            if name:
                records |= self.pick_one(row, column_key, name, found) or records
            parts = parts[length:]
        return records

    def find_parent(self, row, text, task, new_task=None):
        """The task the Parent cell names, an empty one for an empty cell, None with the error noted. It
        is of the same project: a sub-task goes along with the project of its parent."""
        if not text:
            return self.Task
        project = new_task["project"] if new_task else task.project_id
        Task = self.env["project.task"]
        parents = Task.search([("key", "=", text)])
        if parents and parents.project_id != project:
            self.add_error(row, self.env._("The parent %s is in another project.", text))
            return None
        if not parents:
            parents = Task.browse(
                other["task"].id
                for other in self.new_tasks
                if other is not new_task
                and other["task"]
                and other["cells"]["task"] == text
                and other["project"] == project
            )
        if not parents:
            parents = Task.search([("name", "=", text), ("project_id", "=", project.id), ("is_closed", "=", False)])
        return self.pick_one(row, "parent", text, parents - task)

    def find_selection(self, row, column_key, text):
        field_name = SELECTION_FIELDS[column_key]
        for lang in (self.env.lang, "en_US"):
            Task = self.env["project.task"].with_context(lang=lang)
            for value, label in Task._fields[field_name]._description_selection(Task.env):
                if label.lower() == text.lower():
                    return value
        self.pick_one(row, column_key, text, ())
        return None

    def read_hours(self, row, text):
        try:
            hours = float(text or 0)
        except ValueError:
            hours = -1
        if not 0 <= hours < 1e6:
            message = self.env._(
                "%(column)s: “%(text)s” is no number of hours.", column=self.titles["planned_hours"], text=text
            )
            self.add_error(row, message)
        return hours

    def read_day(self, row, key, text, users, project, task):
        """The day at the time the task has, or for a date it does not have, at the start or the end of
        the working day of its people."""
        if not text:
            return False
        try:
            day = date.fromisoformat(text)
        except ValueError:
            day = None
        if day is None or day.year not in IMPORT_YEARS:
            self.add_error(row, self.env._("%(column)s: “%(text)s” is no date.", column=self.titles[key], text=text))
            return False
        present = task and task[DAY_FIELDS[key]]
        tz = self.env.tz
        if present:
            local_time = present.replace(tzinfo=UTC).astimezone(tz).time()
            return datetime.combine(day, local_time, tzinfo=tz).astimezone(UTC).replace(tzinfo=None)
        work_time = self.work_times.get_of_project(users, project)
        return work_time.get_day_bounds(day, tz)[0 if key == "start" else 1]
