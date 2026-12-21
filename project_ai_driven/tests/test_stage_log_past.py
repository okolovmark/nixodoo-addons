import logging
from datetime import datetime, timedelta
from pathlib import Path

from psycopg2.extras import Json

from odoo import Command
from odoo.modules.module import load_script

from ..hooks import PAST_CASES, clear_estimates_that_are_not_numbers, fill_stage_log, post_init_hook
from ..models.project_task import get_size
from .common import ProjectAiDrivenCommon

MIGRATION_SCRIPT = Path(__file__).parents[1] / "migrations" / "20.0.2.33.0" / "post-migration.py"
HOOKS_LOGGER = "odoo.addons.project_ai_driven.hooks"
CREATED = datetime(2026, 1, 5, 10)
LATER = CREATED + timedelta(days=3)
# the first change of a task the log recorded: the log began between LATER and it
RECORDED = CREATED + timedelta(days=10)
NOT_NUMBERS = (float("nan"), float("inf"), float("-inf"))
TASK_STATE_QUERIES = (
    "SELECT id, stage_id, create_date, write_date, date_last_stage_update FROM project_task ORDER BY id",
    "SELECT count(*) FROM mail_message",
)
LOG_STATE_QUERY = """
    SELECT id, task_id, previous_stage_id, stage_id, stage_name, date, user_id, source
      FROM project_task_stage_log
  ORDER BY id
"""


class TestStageLogPast(ProjectAiDrivenCommon):
    """A task is put back by SQL in the state it had before the log existed:
    its dates as given, no row in the log, and the chatter the test gives it,
    as Odoo 20 writes it: the tracked values in the body of the message.
    """

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.Log = cls.env["project.task.stage.log"]
        cls.no_stage = cls.env["project.task.type"]
        cls.no_user = cls.env["res.users"]
        cls.stage_new = cls._create_stage("New", 1)
        cls.stage_progress = cls._create_stage("In Progress", 2)
        cls.stage_done = cls._create_stage("Done", 3, fold=True)
        cls.stage_subtype = cls.env.ref("project.mt_task_stage")
        # the tasks of the database have their rows, and a second run counts again what their past left out:
        # the counts of a test are those of its own tasks
        fill_stage_log(cls.env)
        cls.database_counts = fill_stage_log(cls.env)

    def _create_past_task(self, stage, stage_updated=CREATED, created=CREATED, **values):
        task = self.env["project.task"].create(
            {"name": "Past Task", "project_id": self.project.id, "stage_id": stage.id, **values},
        )
        # created in a transaction of its own: a write in the one that created it is tracked with the creation
        self._flush_tracking()
        self.env.cr.execute(
            "UPDATE project_task SET create_date = %s, create_uid = %s, date_last_stage_update = %s WHERE id = %s",
            (created, self.user_lead.id, stage_updated, task.id),
        )
        self.env.cr.execute("DELETE FROM project_task_stage_log WHERE task_id = %s", (task.id,))
        task.invalidate_recordset()
        return task

    def _track(self, task, old_stage, new_stage, date, author=None, label=None):
        """Post on task the tracking message of a change of its stage, rendered
        by core. A stage is a record, or (id, name) for a name in another
        language; label is the field's in that language.
        """
        field_info = task.fields_get(["stage_id"])["stage_id"]
        if label:
            field_info = {**field_info, "string": label}
        tracking_values = task._create_mail_tracking_values(old_stage, new_stage, "stage_id", field_info)
        message = task._message_log(
            message_type="tracking",
            author_id=(author or self.user_dev.partner_id).id,
            tracking_values=[tracking_values],
        )
        self.env.flush_all()
        self.env.cr.execute(
            "UPDATE mail_message SET date = %s, subtype_id = %s WHERE id = %s",
            (date, self.stage_subtype.id, message.id),
        )
        message.invalidate_recordset()
        return message

    def _record_move(self, task, stage, date, user=None):
        """Move task as a user does once the log exists, and date the recorded row and the tracking message of
        the change: Odoo writes the row when it flushes the stage, then posts the message.
        """
        self.env.cr.execute("SELECT max(id) FROM mail_message")
        last_message_id = self.env.cr.fetchone()[0]
        task.with_user(user or self.user_lead).stage_id = stage
        self._flush_tracking()
        self.env.cr.execute(
            "UPDATE project_task_stage_log SET date = %s WHERE task_id = %s AND stage_id = %s",
            (date, task.id, stage.id),
        )
        self.env.cr.execute(
            "UPDATE mail_message SET date = %s WHERE model = 'project.task' AND res_id = %s AND id > %s",
            (date, task.id, last_message_id),
        )
        self.env.cr.execute(
            "UPDATE project_task SET date_last_stage_update = %s WHERE id = %s",
            (date, task.id),
        )
        task.invalidate_recordset()

    def _fill(self, **expected_counts):
        self.assertLessEqual(expected_counts.keys(), PAST_CASES.keys())
        counts = fill_stage_log(self.env)
        self.assertEqual(
            counts,
            {past_case: count + expected_counts.get(past_case, 0) for past_case, count in self.database_counts.items()},
        )

    def _log_state(self):
        self.env.flush_all()
        self.env.cr.execute(LOG_STATE_QUERY)
        return self.env.cr.fetchall()

    def assertRows(self, task, *expected_rows):
        """The rows of task, in order, as (date, user, previous stage, stage,
        stage name, source).
        """
        rows = self.Log.search([("task_id", "=", task.id)])
        self.assertRecordValues(
            rows,
            [
                {
                    "date": date,
                    "user_id": user.id,
                    "previous_stage_id": previous_stage.id,
                    "stage_id": stage.id,
                    "stage_name": stage_name,
                    "source": source,
                }
                for date, user, previous_stage, stage, stage_name, source in expected_rows
            ],
        )

    def test_tracked_task_gets_its_first_stage_and_its_changes(self):
        task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        self._track(task, self.stage_progress, self.stage_done, LATER, author=self.user_lead.partner_id)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=2)

        no_stage, user_dev, user_lead = self.no_stage, self.user_dev, self.user_lead
        self.assertRows(
            task,
            (CREATED, user_lead, no_stage, self.stage_new, "New", "tracking"),
            (CREATED + timedelta(days=1), user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
            (LATER, user_lead, self.stage_progress, self.stage_done, "Done", "tracking"),
        )

    def test_changes_tracked_by_odoo_are_read_from_the_message_body(self):
        task = (
            self.env["project.task"]
            .with_user(self.user_lead)
            .create(
                {"name": "Tracked Task", "project_id": self.project.id, "stage_id": self.stage_new.id},
            )
        )
        self._flush_tracking()
        task.with_user(self.user_dev).write({"stage_id": self.stage_progress.id, "priority": "1"})
        self._flush_tracking()
        task.with_user(self.user_lead).write({"stage_id": self.stage_done.id})
        self._flush_tracking()
        self.env.cr.execute("DELETE FROM project_task_stage_log WHERE task_id = %s", (task.id,))
        messages = task.message_ids.filtered(lambda message: message.message_type == "tracking").sorted("id")
        self.assertEqual(len(messages), 2)
        self.assertIn("(Priority)", messages[0].body, "a message that tracks another field with the stage")

        self._fill(tracked_task=1, tracked_start=1, tracked_move=2)

        self.assertRows(
            task,
            # the creation is dated to the microsecond, the message to the second
            (min(task.create_date, messages[0].date), self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
            (messages[0].date, self.user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
            (messages[1].date, self.user_lead, self.stage_progress, self.stage_done, "Done", "tracking"),
        )

    def test_tracked_task_created_without_a_stage(self):
        task = self._create_past_task(self.stage_new, stage_updated=LATER)
        self._track(task, self.no_stage, self.stage_new, LATER)

        self._fill(tracked_task=1, tracked_move=1)

        self.assertRows(task, (LATER, self.user_dev, self.no_stage, self.stage_new, "New", "tracking"))

    def test_tracked_task_that_left_its_stage(self):
        task = self._create_past_task(self.no_stage, stage_updated=LATER)
        self._track(task, self.stage_new, self.no_stage, LATER)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1)

        self.assertRows(
            task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
            (LATER, self.user_dev, self.stage_new, self.no_stage, False, "tracking"),
        )

    def test_deleted_stage_keeps_its_tracked_name(self):
        retired_stage = self._create_stage("Retired", 4)
        dropped_stage = self._create_stage("Dropped", 5)
        task = self._create_past_task(self.stage_new, stage_updated=LATER + timedelta(days=1))
        self._track(task, retired_stage, self.stage_new, CREATED + timedelta(days=1))
        self._track(task, self.stage_new, dropped_stage, LATER)
        (retired_stage | dropped_stage).unlink()

        self._fill(tracked_task=1, tracked_start=1, tracked_move=2, untracked_end=1)

        no_stage, user_dev = self.no_stage, self.user_dev
        self.assertRows(
            task,
            (CREATED, self.user_lead, no_stage, no_stage, "Retired", "tracking"),
            (CREATED + timedelta(days=1), user_dev, no_stage, self.stage_new, "New", "tracking"),
            (LATER, user_dev, self.stage_new, no_stage, "Dropped", "tracking"),
            (LATER + timedelta(days=1), self.no_user, no_stage, self.stage_new, "New", "stage_date"),
        )

    def test_untracked_exit_from_a_stage_deleted_since(self):
        """A tracked name that no stage has any more is a stage: the task, in
        none now, left it without a tracked change.
        """
        dropped_stage = self._create_stage("Dropped", 5)
        task = self._create_past_task(self.no_stage, stage_updated=LATER + timedelta(days=1))
        self._track(task, self.stage_new, dropped_stage, LATER)
        dropped_stage.unlink()

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1, untracked_end=1)

        no_stage = self.no_stage
        self.assertRows(
            task,
            (CREATED, self.user_lead, no_stage, self.stage_new, "New", "tracking"),
            (LATER, self.user_dev, self.stage_new, no_stage, "Dropped", "tracking"),
            (LATER + timedelta(days=1), self.no_user, no_stage, no_stage, False, "stage_date"),
        )

    def test_a_tracked_name_is_first_the_stage_the_task_is_in(self):
        self._create_stage("Review", 4)
        review_stage = self._create_stage("Review", 5)
        task = self._create_past_task(review_stage, stage_updated=LATER)
        self._track(task, self.stage_new, review_stage, LATER)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1)

        self.assertEqual(self.Log.search([("task_id", "=", task.id)]).stage_id, self.stage_new | review_stage)

    def test_a_tracked_name_is_the_stage_of_the_task_and_its_project_first(self):
        other_project, third_project = self.env["project.project"].create(
            [{"name": name, "type_ids": [Command.clear()]} for name in ("Other Project", "Third Project")]
        )
        # the same names elsewhere, the one stage of its name, and one name on two other projects
        self._create_stage("In Progress", 0, project=other_project)
        self._create_stage("Done", 0, project=other_project)
        shipped_stage = self._create_stage("Shipped", 1, project=other_project)
        self._create_stage("Parked", 2, project=other_project)
        self._create_stage("Parked", 2, project=third_project)
        task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        self._track(task, (0, "In Progress"), shipped_stage, CREATED + timedelta(days=2))
        self._track(task, shipped_stage, (0, "Parked"), CREATED + timedelta(days=3))
        self._track(task, (0, "Parked"), (0, "Done"), LATER)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=4)

        rows = self.Log.search([("task_id", "=", task.id)])
        self.assertEqual(
            [(row.previous_stage_id, row.stage_id, row.stage_name) for row in rows],
            [
                (self.no_stage, self.stage_new, "New"),
                (self.stage_new, self.stage_progress, "In Progress"),
                (self.stage_progress, shipped_stage, "Shipped"),
                (shipped_stage, self.no_stage, "Parked"),
                (self.no_stage, self.stage_done, "Done"),
            ],
        )

    def test_a_tracked_name_and_label_in_another_language(self):
        self.env.flush_all()
        self.env.cr.execute(
            "UPDATE ir_model_fields SET field_description = field_description || %s WHERE model = %s AND name = %s",
            (Json({"fr_FR": "Étape"}), "project.task", "stage_id"),
        )
        for stage, name in ((self.stage_new, "Nouveau"), (self.stage_progress, "En cours")):
            self.env.cr.execute(
                "UPDATE project_task_type SET name = name || %s WHERE id = %s", (Json({"fr_FR": name}), stage.id)
            )
        task = self._create_past_task(self.stage_progress, stage_updated=LATER)
        self._track(task, (self.stage_new.id, "Nouveau"), (self.stage_progress.id, "En cours"), LATER, label="Étape")

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1)

        self.assertRows(
            task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "Nouveau", "tracking"),
            (LATER, self.user_dev, self.stage_new, self.stage_progress, "En cours", "tracking"),
        )

    def test_a_stage_name_with_markup_characters(self):
        review_stage = self._create_stage("Q&A <review> \"1\" 'a'", 4)
        task = self._create_past_task(review_stage, stage_updated=LATER)
        message = self._track(task, self.stage_new, review_stage, LATER)
        self.assertIn("Q&amp;A &lt;review&gt;", message.body)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1)

        self.assertEqual(self.Log.search([("task_id", "=", task.id)])[-1:].stage_id, review_stage)
        self.assertEqual(self.Log.search([("task_id", "=", task.id)])[-1:].stage_name, review_stage.name)

    def test_a_message_that_is_no_tracking_message_is_no_change(self):
        task = self._create_past_task(self.stage_new)
        message = self._track(task, self.stage_new, self.stage_done, LATER)
        self.env.cr.execute("UPDATE mail_message SET message_type = 'comment' WHERE id = %s", (message.id,))

        self._fill(creation=1)

        self.assertRows(task, (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "creation"))

    def test_author_who_is_no_user(self):
        task = self._create_past_task(self.stage_done, stage_updated=LATER)
        contact = self.env["res.partner"].create({"name": "Contact"})
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1), author=contact)
        self._track(task, self.stage_progress, self.stage_done, LATER)
        self.env.cr.execute(
            "UPDATE mail_message SET author_id = NULL WHERE model = 'project.task' AND res_id = %s AND date = %s",
            (task.id, LATER),
        )

        self._fill(tracked_task=1, tracked_start=1, tracked_move=2)

        self.assertFalse(self.Log.search([("task_id", "=", task.id), ("previous_stage_id", "!=", False)]).user_id)

    def test_author_with_several_users_is_the_one_with_the_lowest_id(self):
        task = self._create_past_task(self.stage_progress, stage_updated=LATER)
        partner = self.user_dev.partner_id
        later_user = self._create_user("Second Login", "project_ai_driven_dev_2", "dev2@example.com")
        self.env.flush_all()
        self.env.cr.execute("UPDATE res_users SET partner_id = %s WHERE id = %s", (partner.id, later_user.id))
        later_user.invalidate_recordset(["partner_id"])
        self._track(task, self.stage_new, self.stage_progress, LATER, author=partner)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1)

        self.assertRows(
            task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
            (LATER, self.user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
        )

    def test_message_of_any_subtype_is_a_change_of_the_task(self):
        task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        bare_message = self._track(task, self.stage_progress, self.stage_done, LATER)
        self.env.cr.execute("UPDATE mail_message SET subtype_id = NULL WHERE id = %s", (bare_message.id,))

        self._fill(tracked_task=1, tracked_start=1, tracked_move=2)

    def test_changes_after_the_last_tracked_one(self):
        task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        stageless_task = self._create_past_task(self.no_stage, stage_updated=LATER)
        self._track(stageless_task, self.stage_new, self.stage_progress, LATER)

        self._fill(tracked_task=2, tracked_start=2, tracked_move=2, untracked_end=2)

        no_stage, no_user = self.no_stage, self.no_user
        self.assertRows(
            task,
            (CREATED, self.user_lead, no_stage, self.stage_new, "New", "tracking"),
            (
                CREATED + timedelta(days=1),
                self.user_dev,
                self.stage_new,
                self.stage_progress,
                "In Progress",
                "tracking",
            ),
            (LATER, no_user, no_stage, self.stage_done, "Done", "stage_date"),
        )
        self.assertRows(
            stageless_task,
            (CREATED, self.user_lead, no_stage, self.stage_new, "New", "tracking"),
            (LATER, self.user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
            (LATER, no_user, no_stage, no_stage, False, "stage_date"),
        )

    def test_current_stage_not_dated_after_the_last_tracked_change(self):
        early_task = self._create_past_task(self.stage_done, stage_updated=LATER - timedelta(seconds=1))
        undated_task = self._create_past_task(self.stage_done, stage_updated=None)
        for task in early_task | undated_task:
            self._track(task, self.stage_new, self.stage_progress, LATER)

        self._fill(tracked_task=2, tracked_start=2, tracked_move=2, undated_end=2)

        for task in early_task | undated_task:
            self.assertRows(
                task,
                (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
                (LATER, self.user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
            )

    def test_later_stage_date_adds_nothing_to_a_history_that_ends_at_the_current_stage(self):
        task = self._create_past_task(self.stage_progress, stage_updated=LATER + timedelta(days=30))
        self._track(task, self.stage_new, self.stage_progress, LATER)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1)

        self.assertEqual(self.Log.search_count([("task_id", "=", task.id)]), 2)

    def test_break_in_a_tracked_chain_stays_as_tracked(self):
        task = self._create_past_task(self.stage_new, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        self._track(task, self.stage_done, self.stage_new, LATER)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=2)

        self.assertRows(
            task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
            (
                CREATED + timedelta(days=1),
                self.user_dev,
                self.stage_new,
                self.stage_progress,
                "In Progress",
                "tracking",
            ),
            (LATER, self.user_dev, self.stage_done, self.stage_new, "New", "tracking"),
        )

    def test_changes_of_the_same_second_keep_their_order(self):
        task = self._create_past_task(self.stage_done, stage_updated=CREATED)
        first_message = self._track(task, self.stage_new, self.stage_progress, CREATED)
        self._track(task, self.stage_progress, self.stage_done, CREATED)
        # only the id of its message says which change is the first: its row is written again, and lies
        # behind that of the second change, where a scan of the table finds it last
        for res_id in (0, task.id):
            self.env.cr.execute("UPDATE mail_message SET res_id = %s WHERE id = %s", (res_id, first_message.id))

        self._fill(tracked_task=1, tracked_start=1, tracked_move=2)

        rows = self.Log.search([("task_id", "=", task.id)])
        self.assertEqual(rows.mapped("stage_name"), ["New", "In Progress", "Done"])

    def test_change_in_the_second_of_the_creation_comes_after_it(self):
        """A message is dated to the second and a task to the microsecond: the
        first change may be dated before the creation.
        """
        created = CREATED + timedelta(microseconds=600000)
        task = self._create_past_task(self.stage_progress, stage_updated=CREATED, created=created)
        self._track(task, self.stage_new, self.stage_progress, CREATED)
        later_task = self._create_past_task(self.stage_progress, stage_updated=LATER, created=created)
        self._track(later_task, self.stage_new, self.stage_progress, LATER)

        self._fill(tracked_task=2, tracked_start=2, tracked_move=2)

        self.assertRows(
            task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
            (CREATED, self.user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
        )
        self.assertRows(
            later_task,
            (created, self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
            (LATER, self.user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
        )

    def test_rows_without_a_date_are_left_out_and_counted(self):
        untracked_task = self._create_past_task(self.stage_new, created=None)
        tracked_task = self._create_past_task(self.stage_done, stage_updated=LATER, created=None)
        self._track(tracked_task, self.stage_new, self.stage_progress, CREATED)
        undated_message = self._track(tracked_task, self.stage_progress, self.stage_done, LATER)
        self.env.cr.execute("UPDATE mail_message SET date = NULL WHERE id = %s", (undated_message.id,))

        self._fill(tracked_task=1, tracked_move=1, undated=3)

        self.assertFalse(self.Log.search([("task_id", "=", untracked_task.id)]))
        self.assertRows(
            tracked_task,
            (CREATED, self.user_dev, self.stage_new, self.stage_progress, "In Progress", "tracking"),
        )
        self._fill(undated=1)

    def test_untracked_task_whose_stage_was_written_after_its_creation(self):
        boundary_task = self._create_past_task(self.stage_progress, stage_updated=CREATED + timedelta(seconds=2))
        later_task = self._create_past_task(self.stage_done, stage_updated=LATER)

        self._fill(stage_date=2)

        no_stage, no_user = self.no_stage, self.no_user
        self.assertRows(
            boundary_task,
            (CREATED + timedelta(seconds=2), no_user, no_stage, self.stage_progress, "In Progress", "stage_date"),
        )
        self.assertRows(later_task, (LATER, no_user, no_stage, self.stage_done, "Done", "stage_date"))

    def test_untracked_task_in_the_stage_it_was_created_in(self):
        stage_updates = (CREATED, CREATED + timedelta(seconds=1), CREATED - timedelta(seconds=5), None)
        tasks = self.env["project.task"].concat(
            self._create_past_task(self.stage_new, stage_updated=stage_updated) for stage_updated in stage_updates
        )

        self._fill(creation=len(tasks))

        for task in tasks:
            self.assertRows(task, (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "creation"))

    def test_task_without_stage_and_tracked_change_gets_nothing(self):
        task = self._create_past_task(self.no_stage, stage_updated=LATER)

        self._fill()

        self.assertFalse(self.Log.search([("task_id", "=", task.id)]))

    def test_archived_task(self):
        tracked_task = self._create_past_task(self.stage_progress, stage_updated=LATER, active=False)
        self._track(tracked_task, self.stage_new, self.stage_progress, LATER)
        untracked_task = self._create_past_task(self.stage_new, active=False)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1, creation=1)

        self.assertEqual(self.Log.search_count([("task_id", "=", tracked_task.id)]), 2)
        self.assertEqual(self.Log.search_count([("task_id", "=", untracked_task.id)]), 1)

    def test_task_with_recorded_rows_gets_the_past_before_the_first(self):
        task = self._create_past_task(self.stage_progress, stage_updated=CREATED + timedelta(days=1))
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        # the message of a recorded change is posted in the second of its row or later: it is no past
        self._record_move(task, self.stage_done, RECORDED)
        self._record_move(task, self.stage_new, RECORDED + timedelta(days=2), user=self.user_dev)
        recorded_rows = self._log_state()

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1)

        no_stage, user_lead = self.no_stage, self.user_lead
        self.assertRows(
            task,
            (CREATED, user_lead, no_stage, self.stage_new, "New", "tracking"),
            (
                CREATED + timedelta(days=1),
                self.user_dev,
                self.stage_new,
                self.stage_progress,
                "In Progress",
                "tracking",
            ),
            (RECORDED, user_lead, self.stage_progress, self.stage_done, "Done", "live"),
            (RECORDED + timedelta(days=2), self.user_dev, self.stage_done, self.stage_new, "New", "live"),
        )
        self.assertLessEqual(set(recorded_rows), set(self._log_state()), "the recorded rows stay as they are")

    def test_task_with_recorded_rows_and_no_tracked_change_gets_its_creation(self):
        task = self._create_past_task(self.stage_new)
        self._record_move(task, self.stage_progress, RECORDED)

        self._fill(creation=1)

        self.assertRows(
            task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "creation"),
            (RECORDED, self.user_lead, self.stage_new, self.stage_progress, "In Progress", "live"),
        )

    def test_task_with_recorded_rows_whose_end_the_chatter_does_not_reach(self):
        """The stage the first row left was entered at a date the fill does
        not know: the task's last stage update is that of a later change.
        """
        task = self._create_past_task(self.stage_done)
        self._track(task, self.stage_new, self.stage_progress, LATER)
        self._record_move(task, self.stage_new, RECORDED)

        self._fill(tracked_task=1, tracked_start=1, tracked_move=1, undated_end=1)

        self.assertEqual(
            self.Log.search([("task_id", "=", task.id)]).mapped("source"), ["tracking", "tracking", "live"]
        )

    def test_creation_not_before_the_first_row_is_left_out(self):
        task = self._create_past_task(self.stage_new, created=RECORDED + timedelta(days=1))
        self._record_move(task, self.stage_progress, RECORDED)

        self._fill(undated=1)

        self.assertEqual(self.Log.search([("task_id", "=", task.id)]).mapped("source"), ["live"])

    def test_task_logged_from_its_creation_gets_nothing(self):
        task = self.env["project.task"].create(
            {"name": "Logged Task", "project_id": self.project.id, "stage_id": self.stage_new.id},
        )
        self._flush_tracking()
        task.stage_id = self.stage_progress
        self._flush_tracking()
        state = self._log_state()

        self._fill()

        self.assertEqual(self._log_state(), state)

    def test_task_whose_first_row_is_from_the_past_is_left_alone(self):
        task = self._create_past_task(self.stage_progress, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, LATER)
        self.env.cr.execute(
            """
            INSERT INTO project_task_stage_log (task_id, stage_id, stage_name, date, source)
                 VALUES (%s, %s, 'In Progress', %s, 'stage_date')
            """,
            (task.id, self.stage_progress.id, LATER),
        )
        state = self._log_state()

        self._fill()

        self.assertEqual(self._log_state(), state)

    def test_second_run_inserts_nothing(self):
        tracked_task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(tracked_task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        self._create_past_task(self.stage_progress, stage_updated=LATER)
        self._create_past_task(self.stage_new)
        self._create_past_task(self.no_stage)
        recorded_task = self._create_past_task(self.stage_progress)
        self._track(recorded_task, self.stage_new, self.stage_progress, LATER)
        self._record_move(recorded_task, self.stage_done, RECORDED)
        unreached_task = self._create_past_task(self.stage_done)
        self._track(unreached_task, self.stage_new, self.stage_progress, LATER)
        self._record_move(unreached_task, self.stage_new, RECORDED)
        fill_stage_log(self.env)
        state = self._log_state()

        self._fill()

        self.assertEqual(self._log_state(), state)

    def test_nothing_is_written_on_the_tasks(self):
        task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        self._create_past_task(self.stage_new)
        self.env.flush_all()

        def task_state():
            state = []
            for query in TASK_STATE_QUERIES:
                self.env.cr.execute(query)
                state.append(self.env.cr.fetchall())
            return state

        state = task_state()

        fill_stage_log(self.env)
        self.env.flush_all()

        self.assertEqual(task_state(), state)

    def test_one_log_line_with_the_counts(self):
        task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(task, self.stage_new, self.stage_progress, CREATED + timedelta(days=1))
        self._create_past_task(self.stage_new)

        # the level by number: Odoo gives the name INFO to a level above it
        with self.assertLogs(HOOKS_LOGGER, level=logging.INFO) as log:
            fill_stage_log(self.env)

        self.assertEqual(len(log.output), 1)
        self.assertIn(
            "1 tasks with stage changes in the chatter, 1 stages they were created in, 1 stage changes,"
            " 1 current stages the chatter does not end at, 0 such stages left out for want of a later stage date,"
            " 0 stages of the other tasks from their last stage update, 1 stages of the other tasks from their creation,"
            " 0 rows left out for want of a date",
            log.output[0],
        )

    def test_post_init_hook_fills(self):
        task = self._create_past_task(self.stage_new)
        post_init_hook(self.env)
        self.assertRows(task, (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "creation"))

    def test_migration_script_fills_on_update_only(self):
        script = load_script(str(MIGRATION_SCRIPT), "post_migration")
        tracked_task = self._create_past_task(self.stage_done, stage_updated=LATER)
        self._track(tracked_task, self.stage_new, self.stage_done, LATER)
        recorded_task = self._create_past_task(self.stage_new)
        self._record_move(recorded_task, self.stage_progress, RECORDED)

        script.migrate(self.env.cr, None)
        self.assertFalse(self.Log.search([("task_id", "=", tracked_task.id)]))
        self.assertEqual(self.Log.search_count([("task_id", "=", recorded_task.id)]), 1)

        script.migrate(self.env.cr, "20.0.2.32.0")
        self.assertRows(
            tracked_task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "tracking"),
            (LATER, self.user_dev, self.stage_new, self.stage_done, "Done", "tracking"),
        )
        self.assertRows(
            recorded_task,
            (CREATED, self.user_lead, self.no_stage, self.stage_new, "New", "creation"),
            (RECORDED, self.user_lead, self.stage_new, self.stage_progress, "In Progress", "live"),
        )


class TestEstimatesThatAreNotNumbers(ProjectAiDrivenCommon):
    """Hours stored as core stores them, where this module's constraint is
    not there: before it is installed, or under a version before 20.0.2.4.1.
    The size is the one the ORM computed from them.
    """

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # what the database holds besides the tasks of a test is not this test's to count
        clear_estimates_that_are_not_numbers(cls.env)

    def _create_task(self, hours):
        task = self.env["project.task"].create({"name": "Old Task", "project_id": self.project.id})
        self.env.flush_all()
        self.env.cr.execute(
            "UPDATE project_task SET allocated_hours = %s, tshirt_estimate = %s WHERE id = %s",
            (hours, get_size(hours) or None, task.id),
        )
        task.invalidate_recordset()
        return task

    def _create_tasks(self):
        return self.env["project.task"].concat(map(self._create_task, (*NOT_NUMBERS, 5)))

    def assertCleared(self, tasks):
        self.assertRecordValues(
            tasks,
            [{"allocated_hours": hours, "tshirt_estimate": size} for hours, size in ((0, False),) * 3 + ((5, "s"),)],
        )

    def test_estimates_that_are_not_numbers_are_set_to_zero(self):
        tasks = self._create_tasks()
        self.assertEqual(tasks.mapped("tshirt_estimate"), ["xxl", "xxl", False, "s"])
        if "remaining_hours" in tasks._fields:
            # hr_timesheet stores the hours less the time spent: what a write of the hours had left
            self.env.cr.execute(
                "UPDATE project_task SET remaining_hours = allocated_hours WHERE id IN %s", [tuple(tasks.ids)]
            )

        with self.assertLogs(HOOKS_LOGGER, level=logging.INFO) as log:
            self.assertEqual(clear_estimates_that_are_not_numbers(self.env), 3)

        # the fields computed from the hours follow without a write of them
        self.assertCleared(tasks)
        if "remaining_hours" in tasks._fields:
            self.env.cr.execute("SELECT remaining_hours FROM project_task WHERE id IN %s", [tuple(tasks[:3].ids)])
            self.assertEqual([row[0] for row in self.env.cr.fetchall()], [0, 0, 0])
        self.assertIn("Estimates that were not a number set to zero: 3 tasks", log.output[0])
        self.assertEqual(clear_estimates_that_are_not_numbers(self.env), 0)

    def test_post_init_hook_sets_estimates_that_are_not_numbers_to_zero(self):
        task = self._create_task(float("nan"))
        post_init_hook(self.env)
        self.assertRecordValues(task, [{"allocated_hours": 0, "tshirt_estimate": False}])

    def test_migration_script_sets_them_to_zero_on_update_only(self):
        script = load_script(str(MIGRATION_SCRIPT), "post_migration")
        tasks = self._create_tasks()

        script.migrate(self.env.cr, None)
        self.assertEqual(tasks[1].allocated_hours, float("inf"))

        script.migrate(self.env.cr, "20.0.2.32.0")
        tasks.invalidate_recordset()
        self.assertCleared(tasks)
