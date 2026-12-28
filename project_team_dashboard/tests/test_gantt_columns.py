from datetime import date, datetime
from uuid import uuid4

from odoo import Command, fields
from odoo.tests.common import new_test_user, tagged

from .common import TeamDashboardCommon

READER_TZ = "Asia/Tokyo"


@tagged("post_install", "-at_install")
class TestGanttColumns(TeamDashboardCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.Task = cls.env["project.task"]
        cls.tags = cls.env["project.tags"].create(
            [{"name": "Firmware %s" % uuid4().hex}, {"name": "Customer Visible %s" % uuid4().hex}]
        )

    def _new_user(self):
        return new_test_user(
            self.env, login="gantt_columns_%s" % uuid4().hex, groups="base.group_user,project.group_project_user"
        )

    def _payload(self):
        Project = self.env["project.project"].with_context(tz=READER_TZ)
        return Project.get_gantt_chart_data(project_ids=[self.project.id])

    def _task_data(self, task_list, task):
        return next(task_data for task_data in task_list if task_data["id"] == task.id)

    def _selection_label(self, task, field_name):
        return dict(task._fields[field_name]._description_selection(task.env))[task[field_name]]

    def _reader_day(self, utc_datetime):
        reader_task = self.Task.with_context(tz=READER_TZ)
        return utc_datetime and fields.Datetime.context_timestamp(reader_task, utc_datetime).date().isoformat()

    def _form_values(self, task):
        return {
            "size_label": self._selection_label(task, "tshirt_estimate"),
            "task_type_label": self._selection_label(task, "task_type"),
            "priority_label": self._selection_label(task, "priority_level"),
            "tag_names": ", ".join(task.tag_ids.mapped("name")),
        }

    def _labelled_task(self, **values):
        return self.Task.create(
            dict(
                {
                    "name": "Calibrate the reflow oven",
                    "project_id": self.project.id,
                    "allocated_hours": 10,
                    "task_type": "technical_debt",
                    "priority_level": "4",
                    "tag_ids": [Command.set(self.tags.ids)],
                },
                **values,
            )
        )

    def test_payload_carries_size_task_type_priority_and_tags_as_the_form_shows_them(self):
        task = self._labelled_task(
            planned_date_start=datetime(2026, 3, 2, 9), planned_date_end=datetime(2026, 3, 6, 17)
        )
        self.assertTrue(task.tshirt_estimate, "an estimate gives the task a Size")
        task_data = self._task_data(self._payload()["tasks"], task)
        self.assertEqual({key: task_data.get(key) for key in self._form_values(task)}, self._form_values(task))

    def test_unscheduled_task_carries_the_form_values_and_its_progress(self):
        task = self._labelled_task(priority_level="0", user_ids=[Command.set(self.user_dev1.ids)])
        self.env["account.analytic.line"].create(
            {
                "name": "Oven profile",
                "project_id": self.project.id,
                "task_id": task.id,
                "user_id": self.user_dev1.id,
                "unit_amount": 2.5,
                "date": date(2026, 3, 2),
            }
        )
        self.assertTrue(0 < task.progress < 1, "the timesheet takes the task part way")
        task_data = self._task_data(self._payload()["unscheduled"], task)
        self.assertEqual({key: task_data.get(key) for key in self._form_values(task)}, self._form_values(task))
        self.assertEqual(task_data.get("progress"), round(task.progress * 100, 2), "a percentage, as the bars read it")

    def test_the_progress_of_an_overrun_task_stops_at_a_hundred(self):
        task = self.Task.create({"name": "Overrun", "project_id": self.project.id, "allocated_hours": 4})
        self.env["account.analytic.line"].create(
            {
                "name": "Oven profile",
                "project_id": self.project.id,
                "task_id": task.id,
                "user_id": self.user_dev1.id,
                "unit_amount": 6,
                "date": date(2026, 3, 2),
            }
        )
        self.assertGreater(task.progress, 1)
        self.assertEqual(self._task_data(self._payload()["unscheduled"], task).get("progress"), 100)

    def test_a_task_without_estimate_type_or_tags_carries_empty_labels(self):
        task = self.Task.create({"name": "Unsized", "project_id": self.project.id})
        self.assertFalse(task.tshirt_estimate or task.task_type or task.tag_ids)
        task_data = self._task_data(self._payload()["unscheduled"], task)
        label_keys = ("size_label", "task_type_label", "tag_names")
        self.assertEqual({key: task_data.get(key) for key in label_keys}, dict.fromkeys(label_keys, ""))

    def test_start_and_end_are_the_readers_days_of_the_task_s_own_planned_dates(self):
        planned_start = datetime(2026, 3, 2, 20)
        planned_end = datetime(2026, 3, 6, 16)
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
            "deadline_only": self.Task.create(
                {"name": "Deadline only", "project_id": self.project.id, "date_deadline": date(2026, 3, 20)}
            ),
        }
        self.assertNotEqual(
            self._reader_day(planned_start), planned_start.date().isoformat(), "the reader's day is not UTC's"
        )
        task_list = self._payload()["tasks"]
        drawn_days = {
            name: tuple(self._task_data(task_list, task).get(key) for key in ("planned_day_start", "planned_day_end"))
            for name, task in tasks.items()
        }
        self.assertEqual(
            drawn_days,
            {
                name: (self._reader_day(task.planned_date_start), self._reader_day(task.planned_date_end))
                for name, task in tasks.items()
            },
        )
        self.assertEqual(drawn_days["deadline_only"], (False, False))

    def test_chosen_columns_come_in_the_order_of_the_chart(self):
        user = self._new_user()
        user.with_user(user).write(
            {
                "gantt_columns": "tags,task_type,size,stage,progress,spent_hours,planned_hours,end,start,"
                "assignees,unknown"
            }
        )
        chosen_columns = [
            "assignees",
            "start",
            "end",
            "planned_hours",
            "spent_hours",
            "progress",
            "stage",
            "size",
            "task_type",
            "tags",
        ]
        self.assertEqual(user._get_gantt_columns(), chosen_columns)
        self.assertEqual(
            self.env["project.project"].with_user(user).get_gantt_chart_data(project_ids=[self.project.id])["columns"],
            chosen_columns,
        )

    def test_a_saved_deadline_shows_end(self):
        user = self._new_user()
        saved_columns = {"deadline": ["end"], "stage,deadline": ["end", "stage"], "deadline,end": ["end"]}
        shown_columns = {}
        for gantt_columns in saved_columns:
            user.with_user(user).write({"gantt_columns": gantt_columns})
            shown_columns[gantt_columns] = user._get_gantt_columns()
        self.assertEqual(shown_columns, saved_columns)

    def test_a_new_user_starts_with_assignees_end_estimate_spent_and_stage(self):
        user = self._new_user()
        self.assertEqual(user.gantt_columns, "assignees,end,planned_hours,spent_hours,stage")
        self.assertEqual(user._get_gantt_columns(), ["assignees", "end", "planned_hours", "spent_hours", "stage"])
