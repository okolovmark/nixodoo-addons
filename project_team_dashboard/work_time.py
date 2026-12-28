from datetime import UTC, datetime, time, timedelta
from functools import cache, reduce
from operator import and_
from zoneinfo import ZoneInfo

from odoo.tools.intervals import Intervals

# The schedules are read in chunks of whole weeks from a Monday, so that each chunk is read once.
CHUNK = timedelta(weeks=8)
FIRST_MONDAY = datetime(2000, 1, 3)
# A schedule without work for three years on end is taken for none.
MAX_IDLE_CHUNKS = 20


class WorkTime:
    """The working time of users, by their schedules and time off: a moment is worked when one of them
    works. A user works on the schedule of their employee, else on the company's; without users the
    company's schedule counts. Moments are naive UTC datetimes, as the ORM keeps them.
    """

    def __init__(self, users, company):
        # sudo: who plans a task may read neither the employees of its people nor their time off
        users = users.sudo().with_company(company)
        self.company = company = company.sudo()
        self.no_record = users.env["resource.resource"]
        self.company_tz = ZoneInfo(company.tz or "UTC")
        # the employee in the company, else the first the user has: not the one of who plans
        employees = [user.employee_id or user.with_context(active_test=True).employee_ids[:1] for user in users]
        self.schedules = [
            (employee.resource_calendar_id or employee.company_id.resource_calendar_id, employee.resource_id)
            for employee in employees
            if employee
        ]
        if not self.schedules or not all(employees):
            self.schedules.append((company.resource_calendar_id, self.no_record))
        self._get_chunk = cache(self._read_chunk)

    @property
    def tz(self):
        resource = self.schedules[0][1]
        return ZoneInfo(resource.tz) if resource else self.company_tz

    def get_time_off(self, start, end):
        """The Intervals, in UTC, in which nobody works for a leave or a public holiday, and not for a
        day or an hour off the schedule."""
        return reduce(
            and_,
            (
                self._get_intervals(calendar._leave_intervals_batch, resource, _aware(start), _aware(end))
                for calendar, resource in self.schedules
            ),
        )

    def get_hours_between(self, start, end):
        end = _aware(end)
        seconds = 0
        for work_start, work_end in self._iter_work(_aware(start)):
            if work_start >= end:
                break
            seconds += (min(work_end, end) - work_start).total_seconds()
        return seconds / 3600

    def get_next_moment(self, moment):
        """The first worked moment from moment on, moment itself on a schedule without work."""
        return next((_naive(work_start) for work_start, _work_end in self._iter_work(_aware(moment))), moment)

    def get_start_after(self, finish, lag_days):
        """The first worked moment lag_days worked days after finish."""
        return self.get_next_moment(self.add_days(finish, lag_days) if lag_days else finish)

    def get_day_bounds(self, day, tz):
        """The first and the last worked moment of a day in the time zone tz, both on that day. 9:00 and
        18:00 on a day off, or for who has no fixed hours."""
        day_start, day_end = (
            datetime.combine(day, bound, tzinfo=tz).astimezone(UTC) for bound in (time.min, time(23, 59))
        )
        worked = []
        for work_start, work_end in self._iter_work(day_start):
            if work_start >= day_end:
                break
            worked += [work_start, min(work_end, day_end)]
        if not worked or (worked[0], worked[-1]) == (day_start, day_end):
            worked = [datetime.combine(day, time(hour), tzinfo=tz) for hour in (9, 18)]
        return _naive(worked[0]), _naive(worked[-1])

    def add_hours(self, moment, hours):
        """The moment at which hours of work from moment on are done."""
        remaining = timedelta(hours=hours)
        for work_start, work_end in self._iter_work(_aware(moment)):
            if remaining <= work_end - work_start:
                return _naive(work_start + remaining)
            remaining -= work_end - work_start
        return moment + timedelta(hours=hours)

    def add_days(self, moment, days):
        """The same time of day, days worked days after moment; after the work before it, for a moment
        off work."""
        moment = self._get_last_moment(moment)
        local_moment = _aware(moment).astimezone(self.tz)
        worked_day = local_moment.date()
        for work_start, work_end in self._iter_work(_aware(moment)):
            # on a flexible schedule one stretch of work covers many days
            last_day = (work_end - timedelta(microseconds=1)).astimezone(self.tz).date()
            next_day = max(work_start.astimezone(self.tz).date(), worked_day + timedelta(days=1))
            while days and next_day <= last_day:
                worked_day = next_day
                next_day += timedelta(days=1)
                days -= 1
            if not days:
                break
        return _naive(datetime.combine(worked_day + timedelta(days=days), local_moment.time(), tzinfo=self.tz))

    def _get_last_moment(self, moment):
        """The last worked moment up to moment, moment itself on a schedule without work."""
        aware_moment = _aware(moment)
        last_index = self._get_chunk_index(aware_moment)
        for index in range(last_index, last_index - MAX_IDLE_CHUNKS, -1):
            for work_start, work_end in reversed(self._get_chunk(index)):
                if work_start < aware_moment:
                    return _naive(min(work_end, aware_moment))
        return moment

    def _iter_work(self, moment):
        index = self._get_chunk_index(moment)
        idle_chunks = 0
        while idle_chunks < MAX_IDLE_CHUNKS:
            chunk = self._get_chunk(index)
            for work_start, work_end in chunk:
                if work_end > moment:
                    yield max(work_start, moment), work_end
            index += 1
            idle_chunks = 0 if chunk else idle_chunks + 1

    def _get_chunk_index(self, moment):
        return (moment - _aware(FIRST_MONDAY)) // CHUNK

    def _read_chunk(self, index):
        start = _aware(FIRST_MONDAY) + index * CHUNK
        work = Intervals()
        for calendar, resource in self.schedules:
            # no schedule at all: every moment is worked
            work |= (
                self._get_intervals(calendar._work_intervals_batch, resource, start, start + CHUNK, is_in_weeks=True)
                if calendar
                else Intervals([(start, start + CHUNK, self.no_record)])
            )
        return [(work_start, work_end) for work_start, work_end, _records in work]

    def _get_intervals(self, read_batch, resource, start, end, is_in_weeks=False):
        """Intervals in UTC without their records: of two people, they are of different models. With
        is_in_weeks they are read from a Monday at the local midnight, from which core lays out the hours
        of a flexible schedule."""
        tz = ZoneInfo(resource.tz) if resource else self.company_tz
        read_start, read_end = start.astimezone(tz), end.astimezone(tz)
        if is_in_weeks:
            first_day = read_start.date() - timedelta(days=read_start.weekday())
            last_day = read_end.date() + timedelta(days=7 - read_end.weekday())
            read_start, read_end = (datetime.combine(day, time.min, tzinfo=tz) for day in (first_day, last_day))
        # core keeps the holidays of other companies out for a resource only
        domain = None if resource else [("count_as", "=", "absence"), ("company_id", "in", [False, self.company.id])]
        intervals = read_batch(read_start, read_end, resource._get_resources_per_tz() or None, domain)
        utc_intervals = (
            (max(interval_start.astimezone(UTC), start), min(interval_end.astimezone(UTC), end), self.no_record)
            for interval_start, interval_end, _records in intervals[resource.id]
        )
        return Intervals(interval for interval in utc_intervals if interval[0] < interval[1])


class WorkTimes:
    """The WorkTime of each task, one for the tasks of the same people and company."""

    def __init__(self):
        self._work_times = {}

    def get(self, task):
        return self.get_of_project(task.user_ids, task.project_id)

    def get_of_project(self, users, project):
        # not the company of who acts: the dates of a task are the same whoever moves it
        project = project.sudo()
        company = project.company_id or project.user_id.company_id or project.create_uid.company_id
        return self.get_of_users(users, company or project.env.company)

    def get_of_users(self, users, company):
        key = (tuple(sorted(users.ids)), company.id)
        if key not in self._work_times:
            self._work_times[key] = WorkTime(users, company)
        return self._work_times[key]


def _aware(moment):
    return moment.replace(tzinfo=UTC)


def _naive(moment):
    # a schedule's day ends at 23:59:59.999999
    return (moment + timedelta(milliseconds=1)).astimezone(UTC).replace(tzinfo=None, microsecond=0)
