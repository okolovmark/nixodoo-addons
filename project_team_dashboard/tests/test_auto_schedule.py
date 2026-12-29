from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

from freezegun import freeze_time

from odoo import Command
from odoo.tests import Form, tagged

from ..work_time import WorkTime
from .common import TeamDashboardCommon

# 2027-01-04 is a Monday
MON, TUE, WED, THU, FRI, SAT, SUN = (datetime(2027, 1, day) for day in range(4, 11))
WEEK = timedelta(days=7)


def at(day, hour=0):
    return day + timedelta(hours=hour)


class AutoScheduleCommon(TeamDashboardCommon):
    """People who work Monday to Friday, 9:00-13:00 and 14:00-18:00, in UTC."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env = cls.env(context=dict(cls.env.context, tz="UTC", test_project_key=True))
        cls.calendar = cls._create_calendar(range(5))
        cls.env.company.write({"resource_calendar_id": cls.calendar.id, "tz": "UTC"})
        (cls.employee_dev1 | cls.employee_dev2).write({"resource_calendar_id": cls.calendar.id, "tz": "UTC"})
        cls.project = cls.env["project.project"].create(
            {
                "name": "Oven Upgrade",
                "allow_task_dependencies": True,
                "is_auto_scheduled": True,
                "company_id": cls.env.company.id,
                "type_ids": [Command.set((cls.stage_backlog | cls.stage_in_progress | cls.stage_done).ids)],
            }
        )
        cls.Task = cls.env["project.task"]
        cls.task_a = cls._create_task("A", at(MON, 9), at(WED, 18))
        cls.task_b = cls._create_task("B", at(THU, 9), at(FRI, 18), depends_on=cls.task_a)

    @classmethod
    def _create_calendar(cls, weekdays):
        return cls.env["resource.calendar"].create(
            {
                "name": "Test schedule",
                "attendance_ids": [
                    Command.create({"dayofweek": str(weekday), "hour_from": hour_from, "hour_to": hour_to})
                    for weekday in weekdays
                    for hour_from, hour_to in ((9, 13), (14, 18))
                ],
            }
        )

    @classmethod
    def _create_task(cls, name, start, end, depends_on=None, users=None, **values):
        return cls.Task.create(
            {
                "name": name,
                "project_id": cls.project.id,
                "stage_id": cls.stage_backlog.id,
                "planned_date_start": start,
                "planned_date_end": end,
                "user_ids": [Command.set((users or cls.user_dev1).ids)],
                "depend_on_ids": [Command.set(depends_on.ids if depends_on else [])],
                **values,
            }
        )

    @classmethod
    def _create_leave(cls, start, end, employee=None):
        return cls.env["resource.calendar.leaves"].create(
            {
                "name": "Dentist",
                "date_from": start,
                "date_to": end,
                "resource_id": employee.resource_id.id if employee else False,
                "calendar_id": False,
                "company_id": cls.env.company.id,
            }
        )

    def _dates(self, task):
        return (task.planned_date_start, task.planned_date_end)


@tagged("post_install", "-at_install")
class TestAutoSchedule(AutoScheduleCommon):
    def test_a_task_moves_later_with_the_one_before_it_and_back(self):
        self.task_a.planned_date_end = at(FRI, 18)
        self.assertEqual(self._dates(self.task_b), (at(MON + WEEK, 9), at(TUE + WEEK, 18)), "after the weekend")

        self.task_a.planned_date_end = at(WED, 18)
        self.assertEqual(self._dates(self.task_b), (at(THU, 9), at(FRI, 18)))

    def test_a_task_starts_in_the_hour_the_one_before_it_ends_and_keeps_its_working_hours(self):
        self.task_a.planned_date_end = at(THU, 13)
        self.assertEqual(self._dates(self.task_b), (at(THU, 14), at(MON + WEEK, 13)))

    def test_the_move_goes_down_the_chain(self):
        task_c = self._create_task("C", at(MON + WEEK, 9), at(MON + WEEK, 18), depends_on=self.task_b)
        self.task_a.planned_date_end = at(FRI, 18)
        self.assertEqual(self._dates(task_c), (at(WED + WEEK, 9), at(WED + WEEK, 18)))

    def test_the_latest_of_several_predecessors_decides(self):
        late_task = self._create_task("Late", at(MON, 9), at(MON + WEEK, 18))
        self.task_b.depend_on_ids = [Command.link(late_task.id)]
        self.assertEqual(self.task_b.planned_date_start, at(TUE + WEEK, 9))
        self.task_a.planned_date_end = at(FRI, 18)
        self.assertEqual(self.task_b.planned_date_start, at(TUE + WEEK, 9))

    def test_a_lag_counts_worked_days(self):
        self.task_a.planned_date_end = at(THU, 18)
        self.task_b.gantt_set_dependency_lag(self.task_a.id, 2)
        self.assertEqual(self.task_b.planned_date_start, at(TUE + WEEK, 9), "Friday and Monday pass")

    def test_who_works_on_the_weekend_has_no_day_off_in_the_lag_nor_in_the_task(self):
        self.employee_dev1.resource_calendar_id = self._create_calendar(range(7))
        self.task_a.planned_date_end = at(THU, 18)
        self.task_b.gantt_set_dependency_lag(self.task_a.id, 1)
        self.assertEqual(self._dates(self.task_b), (at(SAT, 9), at(SUN, 18)))

    def test_a_day_counts_when_one_of_the_assignees_works(self):
        self._create_leave(at(FRI), at(FRI, 23), self.employee_dev1)
        both = self.user_dev1 | self.user_dev2
        alone = self._create_task("Alone", at(THU, 9), at(THU, 18), depends_on=self.task_a)
        together = self._create_task("Together", at(THU, 9), at(THU, 18), depends_on=self.task_a, users=both)
        self.task_a.planned_date_end = at(THU, 18)
        self.assertEqual(alone.planned_date_start, at(MON + WEEK, 9))
        self.assertEqual(together.planned_date_start, at(FRI, 9))

    def test_a_task_nobody_is_assigned_to_goes_by_the_schedule_of_the_company(self):
        self._create_leave(at(FRI), at(FRI, 23))
        self.task_b.user_ids = False
        self.task_a.planned_date_end = at(THU, 18)
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))

    def test_a_start_chosen_by_hand_is_the_earliest_one(self):
        self.task_b.write({"planned_date_start": at(TUE + WEEK, 9), "planned_date_end": at(WED + WEEK, 18)})
        self.assertEqual(self.task_b.planned_not_before, at(TUE + WEEK, 9))
        self.task_a.planned_date_end = at(TUE, 18)
        self.assertEqual(self.task_b.planned_date_start, at(TUE + WEEK, 9))
        self.task_a.planned_date_end = at(TUE + WEEK, 18)
        self.assertEqual(self.task_b.planned_date_start, at(WED + WEEK, 9))

        self.task_b.planned_not_before = False
        self.task_a.planned_date_end = at(TUE, 18)
        self.assertEqual(self._dates(self.task_b), (at(WED, 9), at(THU, 18)), "cleared, it follows")

    def test_a_task_moved_before_its_predecessor_goes_back_after_it(self):
        self.task_b.write({"planned_date_start": at(MON, 9), "planned_date_end": at(TUE, 18)})
        self.assertEqual(self._dates(self.task_b), (at(THU, 9), at(FRI, 18)))

    def test_a_longer_task_keeps_its_earliest_start(self):
        self.task_b.planned_not_before = at(WED, 9)
        self.task_b.write({"planned_date_start": at(THU, 9), "planned_date_end": at(MON + WEEK, 18)})
        self.assertEqual(self.task_b.planned_not_before, at(WED, 9), "the start did not move")

    def test_one_date_moves_alone(self):
        starting = self._create_task("Starts", at(THU, 9), False, depends_on=self.task_a)
        ending = self._create_task("Ends", False, at(THU, 9), depends_on=self.task_a)
        undated = self._create_task("Undated", False, False, depends_on=self.task_a)
        self.task_a.planned_date_end = at(FRI, 18)
        self.assertEqual(self._dates(starting), (at(MON + WEEK, 9), False))
        self.assertEqual(self._dates(ending), (False, at(MON + WEEK, 9)))
        self.assertEqual(self._dates(undated), (False, False))

    def test_a_milestone_moves_as_a_point(self):
        milestone = self._create_task("Go live", at(THU, 9), at(THU, 9), depends_on=self.task_a, task_type="milestone")
        self.task_a.planned_date_end = at(FRI, 18)
        self.assertEqual(self._dates(milestone), (at(MON + WEEK, 9), at(MON + WEEK, 9)))

    def test_a_parent_moves_through_its_open_sub_tasks(self):
        parent = self._create_task("Parent", False, False, depends_on=self.task_a)
        first = self._create_task("First", at(THU, 9), at(THU, 18), parent_id=parent.id)
        second = self._create_task("Second", at(FRI, 9), at(FRI, 18), parent_id=parent.id, depends_on=first)
        done = self._create_task("Kick-off", at(THU, 9), at(THU, 13), parent_id=parent.id, state="1_done")
        follower = self._create_task("Follower", at(MON + WEEK, 9), at(MON + WEEK, 18), depends_on=parent)

        self.task_a.planned_date_end = at(FRI, 18)

        self.assertEqual(self._dates(first), (at(MON + WEEK, 9), at(MON + WEEK, 18)))
        self.assertEqual(self._dates(second), (at(TUE + WEEK, 9), at(TUE + WEEK, 18)))
        self.assertEqual(self._dates(done), (at(THU, 9), at(THU, 13)))
        self.assertEqual(self._dates(parent), (at(THU, 9), at(TUE + WEEK, 18)))
        self.assertEqual(follower.planned_date_start, at(WED + WEEK, 9))

    def test_tasks_that_stay(self):
        plain_project = self.env["project.project"].create({"name": "Plain", "allow_task_dependencies": True})
        staying_values = {
            "in progress": {"stage_id": self.stage_in_progress.id},
            "done": {"state": "1_done"},
            "cancelled": {"state": "1_canceled"},
            "manual": {"is_manually_scheduled": True},
            "in a project without the switch": {"project_id": plain_project.id},
        }
        tasks = {
            case: self._create_task(case, at(THU, 9), at(FRI, 18), depends_on=self.task_a, **values)
            for case, values in staying_values.items()
        }
        tasks["with logged hours"] = self._create_task("Logged", at(THU, 9), at(FRI, 18), depends_on=self.task_a)
        self.env["account.analytic.line"].create(
            {
                "name": "Work",
                "project_id": self.project.id,
                "task_id": tasks["with logged hours"].id,
                "user_id": self.user_dev1.id,
                "unit_amount": 1,
            }
        )
        self.task_a.planned_date_end = at(FRI, 18)
        for case, task in tasks.items():
            with self.subTest(case):
                self.assertEqual(self._dates(task), (at(THU, 9), at(FRI, 18)))

    def test_closing_a_predecessor_early_or_late_moves_the_task_to_that_moment(self):
        self.task_b.planned_not_before = False
        for closed_at in (at(TUE, 12), at(THU, 16)):
            with self.subTest(closed_at=closed_at), freeze_time(closed_at):
                self.task_a.state = "01_in_progress"
                self.assertEqual(self.task_b.planned_date_start, at(THU, 9), "open, its planned end counts")
                self.task_a.state = "1_done"
                self.assertEqual(self.task_b.planned_date_start, closed_at)

    def test_a_closed_predecessor_dragged_to_another_stage_moves_nothing(self):
        self.task_b.planned_not_before = False
        with freeze_time(at(TUE, 12)):
            self.task_a.state = "1_done"
        with freeze_time(at(FRI, 12)):
            self.task_a.stage_id = self.stage_done
        self.assertEqual(self.task_a.closed_on, at(TUE, 12))
        self.assertEqual(self.task_b.planned_date_start, at(TUE, 12))

    def test_a_sub_task_closed_in_the_list_of_its_parent_has_its_moment(self):
        parent = self._create_task("Parent", False, False)
        sub_task = self._create_task("Sub", at(MON, 9), at(MON, 18), parent_id=parent.id)
        with freeze_time(at(TUE, 12)):
            parent.child_ids = [Command.update(sub_task.id, {"state": "1_done"})]
        self.assertEqual(sub_task.closed_on, at(TUE, 12))

    def test_a_stage_and_a_start_chosen_in_one_save_both_stay(self):
        with freeze_time(at(TUE, 12)):
            self.task_a.state = "1_done"
        dates = (at(MON + WEEK, 9), at(TUE + WEEK, 18))
        self.task_b.write(
            {"stage_id": self.stage_other.id, "planned_date_start": dates[0], "planned_date_end": dates[1]}
        )
        self.assertEqual(self._dates(self.task_b), dates)
        self.assertEqual(self.task_b.planned_not_before, dates[0])

    def test_predecessors_that_hold_nobody(self):
        self.task_a.planned_date_end = at(FRI, 18)
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))
        for case, values in (
            ("cancelled", {"state": "1_canceled"}),
            ("archived", {"active": False}),
            ("without an end", {"planned_date_end": False}),
        ):
            with self.subTest(case), self.env.cr.savepoint() as savepoint:
                self.task_a.write(values)
                self.task_b.write({"planned_date_start": at(MON, 9), "planned_date_end": at(TUE, 18)})
                self.assertEqual(self._dates(self.task_b), (at(MON, 9), at(TUE, 18)))
                savepoint.rollback()

    def test_a_task_the_user_may_not_edit_moves_and_says_why(self):
        self.task_b.user_ids = self.user_dev2
        hidden_project = self.env["project.project"].create(
            {
                "name": "Hidden",
                "privacy_visibility": "followers",
                "allow_task_dependencies": True,
                "is_auto_scheduled": True,
            }
        )
        hidden_task = self._create_task(
            "Hidden",
            at(THU, 9),
            at(FRI, 18),
            depends_on=self.task_a,
            users=self.user_dev2,
            project_id=hidden_project.id,
        )
        self.task_a.key = "OVN-1"
        self.assertFalse(hidden_task.with_user(self.user_dev1).has_access("read"))

        self.task_a.with_user(self.user_dev1).planned_date_end = at(FRI, 18)

        self.assertEqual(hidden_task.planned_date_start, at(MON + WEEK, 9))
        note = hidden_task.message_ids[:1]
        self.assertIn("The task waits for OVN-1.", note.body)
        self.assertIn("(UTC)", note.body)
        self.assertEqual(note.author_id, self.user_dev1.partner_id)
        self.assertFalse(note.notified_partner_ids)

    def test_tasks_that_wait_for_each_other_through_their_parents_stay_and_the_others_move(self):
        parent = self._create_task("Parent", False, False)
        first = self._create_task("First", at(MON, 9), at(MON, 18), parent_id=parent.id)
        outside = self._create_task("Outside", at(TUE, 9), at(TUE, 18), depends_on=parent)
        second = self._create_task("Second", at(WED, 9), at(WED, 18), parent_id=parent.id, depends_on=outside)
        follower = self._create_task("Follower", at(TUE, 9), at(TUE, 18), depends_on=first)
        dates = [self._dates(task) for task in (outside, second)]
        for day in (TUE, WED, THU):
            first.planned_date_end = at(day, 18)
        self.assertEqual([self._dates(task) for task in (outside, second)], dates)
        self.assertEqual(self._dates(follower), (at(FRI, 9), at(FRI, 18)))

    def test_a_deleted_task_holds_nobody(self):
        late_task = self._create_task("Late", at(MON, 9), at(MON + WEEK, 18))
        self.task_b.depend_on_ids = [Command.link(late_task.id)]
        self.assertEqual(self.task_b.planned_date_start, at(TUE + WEEK, 9))
        late_task.unlink()
        self.assertEqual(self._dates(self.task_b), (at(THU, 9), at(FRI, 18)))

    def test_a_dependency_removed_from_either_side_holds_nobody(self):
        for task, field_name, other_task in (
            (self.task_a, "dependent_ids", self.task_b),
            (self.task_b, "depend_on_ids", self.task_a),
        ):
            with self.subTest(field_name), self.env.cr.savepoint() as savepoint:
                self.task_a.planned_date_end = at(FRI, 18)
                self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))
                task[field_name] = [Command.unlink(other_task.id)]
                self.assertEqual(self.task_b.planned_date_start, at(THU, 9), "back to the start chosen")
                savepoint.rollback()

    def test_the_followers_of_a_parent_move_when_a_sub_task_leaves_it(self):
        parent = self._create_task("Parent", False, False)
        self._create_task("Short", at(MON, 9), at(MON, 18), parent_id=parent.id)
        long_task = self._create_task("Long", at(MON, 9), at(THU, 18), parent_id=parent.id)
        follower = self._create_task("Follower", at(TUE, 9), at(TUE, 18), depends_on=parent)
        self.assertEqual(follower.planned_date_start, at(FRI, 9))
        long_task.parent_id = False
        self.assertEqual(follower.planned_date_start, at(TUE, 9))

    def test_a_task_brought_into_the_project_keeps_its_start_with_its_sub_tasks(self):
        plain_project = self.env["project.project"].create({"name": "Plain", "allow_task_dependencies": True})
        parent = self._create_task("Parent", False, False, project_id=plain_project.id)
        sub_task = self._create_task(
            "Sub",
            at(THU + WEEK, 9),
            at(THU + WEEK, 18),
            parent_id=parent.id,
            project_id=plain_project.id,
            display_in_project=False,
        )
        self.assertFalse(sub_task.planned_not_before)
        parent.depend_on_ids = self.task_a
        parent.project_id = self.project
        self.assertEqual(sub_task.project_id, self.project)
        self.assertEqual(sub_task.planned_date_start, at(THU + WEEK, 9))
        self.assertEqual(sub_task.planned_not_before, at(THU + WEEK, 9))

    def test_the_followers_of_a_task_do_not_wait_for_its_copy(self):
        self.task_b.planned_not_before = False
        task_copy = self.task_a.copy({"planned_date_start": at(MON + WEEK, 9), "planned_date_end": at(WED + WEEK, 18)})
        self.assertFalse(task_copy.dependent_ids)
        self.assertEqual(self._dates(task_copy), (at(MON + WEEK, 9), at(WED + WEEK, 18)), "as planned anew")
        self.assertEqual(self.task_b.depend_on_ids, self.task_a)
        self.assertEqual(self._dates(self.task_b), (at(THU, 9), at(FRI, 18)))
        follower_copy = self.task_b.copy()
        self.assertEqual(follower_copy.depend_on_ids, self.task_a)
        self.assertFalse(follower_copy.planned_not_before, "it follows as the original does")

    def test_a_copy_of_a_task_moved_later_is_placed_once(self):
        self.task_a.planned_date_end = at(FRI, 18)
        task_copy = self.task_b.copy()
        self.assertEqual(self._dates(task_copy), self._dates(self.task_b))
        self.assertFalse(task_copy.message_ids.filtered(lambda message: "Auto-scheduling" in message.body))

    def test_a_task_made_a_sub_task_from_its_parent_keeps_its_choice_and_its_closing(self):
        with freeze_time(at(TUE, 12)):
            self.task_a.state = "1_done"
        self.task_b.planned_not_before = at(TUE, 9)
        with freeze_time(at(FRI, 12)):
            parent = self._create_task("Parent", False, False, child_ids=[Command.link(self.task_a.id)])
            parent.child_ids = [Command.link(self.task_b.id)]
        self.assertEqual(self.task_a.closed_on, at(TUE, 12))
        self.assertEqual(self.task_b.planned_not_before, at(TUE, 9))

    def test_a_next_occurrence_starts_by_its_interval_and_does_not_hold_the_followers(self):
        recurring_task = self._create_task(
            "Weekly",
            at(MON, 9),
            at(MON, 18),
            recurring_task=True,
            repeat_interval=1,
            repeat_unit="week",
            repeat_type="forever",
        )
        follower = self._create_task("Follower", at(TUE, 9), at(TUE, 18), depends_on=recurring_task)
        with freeze_time(at(MON, 18)):
            recurring_task.state = "1_done"
        next_task = recurring_task.recurrence_id.task_ids - recurring_task
        self.assertEqual(self._dates(next_task), (at(MON + WEEK, 9), at(MON + WEEK, 18)))
        self.assertEqual(next_task.planned_not_before, at(MON + WEEK, 9))
        self.assertEqual(follower.depend_on_ids, recurring_task)
        self.assertEqual(self._dates(follower), (at(TUE, 9), at(TUE, 18)))

    def test_a_task_keeps_its_working_hours_when_a_leave_is_added_within_it(self):
        self._create_leave(at(FRI), at(FRI, 23), self.employee_dev1)
        self.task_a.planned_date_end = at(THU, 18)
        self.assertEqual(self._dates(self.task_b), (at(MON + WEEK, 9), at(TUE + WEEK, 18)))

    def test_the_dates_do_not_depend_on_the_company_of_who_moves_the_task(self):
        other_company = self.env["res.company"].create({"name": "Other"})
        other_company.resource_calendar_id = self._create_calendar(range(7))
        self.project.company_id = False
        self.project.user_id = self.user_dev1
        self.task_a.with_company(other_company).planned_date_end = at(FRI, 18)
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))

    def test_a_sub_task_does_not_wait_for_its_own_parent(self):
        parent = self._create_task("Parent", False, False)
        sub_task = self._create_task("Sub", at(MON, 9), at(MON, 18), parent_id=parent.id, depends_on=parent)
        sub_task.planned_date_end = at(TUE, 18)
        self.assertEqual(self._dates(sub_task), (at(MON, 9), at(TUE, 18)))


@tagged("post_install", "-at_install")
class TestAutoScheduleSwitch(AutoScheduleCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.project.is_auto_scheduled = False
        (cls.task_a | cls.task_b).planned_not_before = False
        cls.task_b.write({"planned_date_start": at(MON + WEEK, 9), "planned_date_end": at(TUE + WEEK, 18)})
        cls.task_c = cls._create_task("C", at(TUE + WEEK, 9), at(TUE + WEEK, 18), depends_on=cls.task_b)

    def test_switching_on_with_the_dependencies_keeps_the_gaps(self):
        self.task_a.state = "1_done"
        self.project.allow_task_dependencies = False
        self.project.write({"is_auto_scheduled": True, "allow_task_dependencies": True})
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))

    def test_switching_on_two_projects_at_once_keeps_the_gap_between_them(self):
        other_project = self.project.copy({"name": "Other"})
        other_task = self._create_task(
            "Elsewhere", at(FRI + WEEK, 9), at(FRI + WEEK, 18), depends_on=self.task_a, project_id=other_project.id
        )
        (self.project | other_project).write({"is_auto_scheduled": True})
        self.assertEqual(other_task.planned_date_start, at(FRI + WEEK, 9))

    def test_switching_on_moves_only_the_tasks_that_start_too_early(self):
        self.project.is_auto_scheduled = True
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9), "the gap after A stays")
        self.assertEqual(self.task_b.planned_not_before, at(MON + WEEK, 9))
        self.assertEqual(self._dates(self.task_c), (at(WED + WEEK, 9), at(WED + WEEK, 18)))

    def test_the_form_tells_how_many_tasks_move_before_the_save(self):
        project_form = Form(self.project)
        self.assertFalse(project_form.auto_schedule_notice)
        project_form.is_auto_scheduled = True
        self.assertIn("move on save: 1", project_form.auto_schedule_notice)
        self.assertEqual(self.task_c.planned_date_start, at(TUE + WEEK, 9))
        project_form.save()
        self.assertEqual(self.task_c.planned_date_start, at(WED + WEEK, 9))

    def test_without_the_switch_nothing_moves(self):
        self.task_a.planned_date_end = at(TUE + WEEK, 18)
        self.assertEqual(self.task_b.planned_date_start, at(MON + WEEK, 9))
        self.assertFalse(self.task_b.planned_not_before)

    def test_a_project_without_task_dependencies_moves_nothing(self):
        self.project.write({"is_auto_scheduled": True, "allow_task_dependencies": False})
        self.assertEqual(self.task_c.planned_date_start, at(TUE + WEEK, 9))


@tagged("post_install", "-at_install")
class TestGanttSchedulePayload(AutoScheduleCommon):
    def _payload(self, user=None):
        Project = self.env["project.project"].with_user(user or self.env.user)
        return Project.get_gantt_chart_data(project_ids=self.project.ids)

    def _time_off(self, payload, task):
        return payload["time_off"][self._task_data(payload, task)["time_off"]]

    def _task_data(self, payload, task):
        return next(task_data for task_data in payload["tasks"] if task_data["id"] == task.id)

    def test_the_first_day_a_task_may_start_on(self):
        self.project.is_auto_scheduled = False
        self.task_a.planned_date_end = at(THU, 18)
        self.assertEqual(
            self._task_data(self._payload(), self.task_b)["depend_on_min_days"], {self.task_a.id: "2027-01-07"}
        )
        self.task_b.gantt_set_dependency_lag(self.task_a.id, 2)
        self.assertEqual(
            self._task_data(self._payload(), self.task_b)["depend_on_min_days"], {self.task_a.id: "2027-01-12"}
        )

    def test_time_off_without_its_reason_also_for_who_may_not_read_it(self):
        leave = self._create_leave(at(FRI, 9), at(FRI, 18), self.employee_dev1)
        self.assertFalse(leave.with_user(self.user_dev2).has_access("read"))
        both = self.user_dev1 | self.user_dev2
        together = self._create_task("Together", at(THU, 9), at(FRI, 18), users=both)

        payload = self._payload(self.user_dev2)

        friday = ["2027-01-08 09:00:00", "2027-01-08 18:00:00"]
        self.assertEqual(payload["time_off"]["user_%s" % self.user_dev1.id], [friday])
        self.assertEqual(payload["time_off"]["user_%s" % self.user_dev2.id], [])
        self.assertEqual(self._time_off(payload, self.task_b), [friday])
        self.assertEqual(self._time_off(payload, together), [], "one of the two works")
        self.assertNotIn("Dentist", str(payload))

    def test_a_public_holiday_is_time_off_for_everybody(self):
        self._create_leave(at(FRI), at(FRI, 23))
        self.task_b.user_ids = False
        payload = self._payload()
        friday = ["2027-01-08 00:00:00", "2027-01-08 23:00:00"]
        self.assertEqual(payload["time_off"]["user_%s" % self.user_dev1.id], [friday])
        self.assertEqual(self._time_off(payload, self.task_b), [friday])

    def test_a_public_holiday_in_a_leave_is_a_period_of_its_own(self):
        self._create_leave(at(FRI), at(FRI, 23))
        self._create_leave(at(THU), at(SAT), self.employee_dev1)
        self.assertEqual(
            self._time_off(self._payload(), self.task_b),
            [
                ["2027-01-07 00:00:00", "2027-01-08 00:00:00"],
                ["2027-01-08 00:00:00", "2027-01-08 23:00:00"],
                ["2027-01-08 23:00:00", "2027-01-09 00:00:00"],
            ],
        )

    def test_a_holiday_of_another_company_is_none_of_this_one(self):
        other_company = self.env["res.company"].create({"name": "Other"})
        self._create_leave(at(FRI), at(FRI, 23)).company_id = other_company
        self.task_b.user_ids = False
        self.assertEqual(self._time_off(self._payload(), self.task_b), [])
        self.task_a.planned_date_end = at(THU, 18)
        self.assertEqual(self.task_b.planned_date_start, at(FRI, 9))

    def test_the_holidays_of_a_company_are_read_once_for_all_its_people(self):
        self._create_leave(at(FRI), at(FRI, 23))
        self._create_task("Together", at(THU, 9), at(FRI, 18), users=self.user_dev1 | self.user_dev2)
        calendar_class = self.env.registry["resource.calendar"]
        read_leaves = calendar_class._leave_intervals_batch
        holiday_reads = []

        def _leave_intervals_batch(calendar, start, end, resources_per_tz=None, domain=None):
            if not resources_per_tz:
                holiday_reads.append(calendar)
            return read_leaves(calendar, start, end, resources_per_tz, domain)

        with patch.object(calendar_class, "_leave_intervals_batch", _leave_intervals_batch):
            payload = self._payload()

        friday = ["2027-01-08 00:00:00", "2027-01-08 23:00:00"]
        self.assertEqual(list(payload["time_off"].values()), [[friday]] * 4, "two people, alone and together")
        self.assertEqual(len(holiday_reads), 1)

    def test_time_off_that_counts_as_work_is_not_shown(self):
        self._create_leave(at(FRI, 9), at(FRI, 18), self.employee_dev1).count_as = "working_time"
        self.assertEqual(self._payload()["time_off"]["user_%s" % self.user_dev1.id], [])


@tagged("post_install", "-at_install")
class TestWorkTime(AutoScheduleCommon):
    def _work_time(self):
        return WorkTime(self.user_dev1, self.env.company)

    def test_days_of_a_fully_flexible_person_are_all_days(self):
        self.employee_dev1.resource_calendar_id = self.env["resource.calendar"].create(
            {"name": "Free", "calendar_type": "undefined", "hours_per_day": 0, "hours_per_week": 0}
        )
        self.assertEqual(self._work_time().get_start_after(at(THU, 18), 2), at(SAT, 18))

    def test_a_flexible_schedule_starts_its_week_on_monday(self):
        self.employee_dev1.resource_calendar_id = self.env["resource.calendar"].create(
            {"name": "Flexible", "calendar_type": "undefined", "hours_per_day": 8, "hours_per_week": 40}
        )
        for timezone in ("UTC", "Asia/Manila", "America/New_York"):
            with self.subTest(timezone):
                self.employee_dev1.tz = timezone
                tz = ZoneInfo(timezone)
                work_time = self._work_time()
                midnights = [day.replace(tzinfo=tz) for day in (MON, WED, FRI, SAT + 8 * WEEK)]
                moments = [
                    work_time.get_next_moment(midnight.astimezone(UTC).replace(tzinfo=None)) for midnight in midnights
                ]
                days = [moment.replace(tzinfo=UTC).astimezone(tz).weekday() for moment in moments]
                self.assertEqual(days, [0, 2, 4, 0])

    def test_the_clock_change_keeps_the_hours_of_the_schedule(self):
        self.employee_dev1.tz = "Europe/Berlin"
        # the clocks go forward on Sunday 28 March 2027
        friday_evening = datetime(2027, 3, 26, 17)
        self.assertEqual(self._work_time().get_next_moment(friday_evening), datetime(2027, 3, 29, 7))

    def test_a_task_of_several_years_keeps_its_hours(self):
        work_time = self._work_time()
        start, end = datetime(2027, 1, 4, 9), datetime(2032, 1, 30, 18)
        self.assertEqual(work_time.add_hours(start, work_time.get_hours_between(start, end)), end)

    def test_a_short_window_reads_one_chunk(self):
        work_time = self._work_time()
        self.assertEqual(work_time.get_hours_between(at(MON, 9), at(TUE, 18)), 16)
        self.assertLessEqual(work_time._get_chunk.cache_info().currsize, 1)
