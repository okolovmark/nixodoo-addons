# Auto-scheduling moves dependent tasks in working time, project by project

Status: accepted (2026-12-28)

The Gantt chart drew a dependency whose successor starts too early red, and moved nothing: a move rewrites the dates of other people's tasks without them asking. A plan of a chain of tasks then had to be moved task by task.

**A project switches it on.** `is_auto_scheduled` is off by default. There, a task starts at the first working moment after the tasks it depends on, later or earlier as they move, as an auto-scheduled task of Microsoft Project does. One task can be left out (`is_manually_scheduled`). The project's choice covers tasks the user who causes a move may not edit: they move in sudo, and their chatter says what moved them.

**A start chosen by hand is a bound, not a fixed date.** Every change of the planned start that is not auto-scheduling's own is stored as `planned_not_before`. Without it the first move of a predecessor would close every gap a planner left on purpose. Switching a project on stores the present starts the same way, so that only the tasks that break a dependency move. The working hours between the dates chosen are stored too (`planned_work_hours`): counted again at each move, a leave approved within the task would shorten it for good.

**The moment a task was closed is a field of its own** (`closed_on`). Core's `date_last_stage_update` also changes when a closed task is dragged to another stage, and would move the tasks behind it.

**Time is working time of the assignees**, hours and lags alike: a moment counts when one of the assignees works, by the employee's schedule, time off and public holidays; else the schedule of the project's company counts. `WorkTime` reads it from core's `resource.calendar`. The first allowed day of a lag comes to the client from the server, for the red arrows of every project.

**The new dates are worked out before any is written.** `TaskSchedule` orders the tasks behind the changed ones, works on dates of its own, then writes the ones that differ. The same run without the write gives the number the project form shows before the switch is saved. Two tasks can wait for each other through their parents, which core's check of `depend_on_ids` does not see: they are left where they are, or every write would push them further.

**One run per write, after it.** Core writes the state of tasks inside a write of their stage, their project or the project's settings. A run in the middle would place a task before its new start is stored, so a context key keeps the inner writes out.

**A copy and a next occurrence hold nobody.** Core makes the tasks that wait for a task wait for its copy too. That changed a state; here it would move them behind every occurrence of a recurring task.

Rejected:

- Moving tasks in every project, or only later: the first surprises who never asked, the second leaves a plan late after a predecessor caught up.
- Moving a started task, or only its end: the plan would contradict the work.
- A nightly run for overdue predecessors: a task waits for the planned end until somebody changes it or closes the task.
- Levelling: two tasks of one person may land on the same days, and the chart outlines the overlap.

**Consequences.**

- A new or changed leave moves a task only at the next change around it.
- Lags entered before count working days from this version on, on every project.
- The chart shades time off. It tells every reader of a task when its assignees are away, without a reason or a kind, which core lets them see of nobody but themselves.

Reversal cost: switching the projects off leaves the dates where they are; the fields and `project_task_schedule.py` go.
