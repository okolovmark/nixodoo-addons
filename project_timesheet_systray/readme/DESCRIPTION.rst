A **Timelog** item in the header of the web client runs the timesheet timer
of ``hr_timesheet_time_control`` on the user's tasks. A timer is a
timesheet line of the user with a start time and no duration yet. In a
project whose *Timesheets* is off, such a line is a timer only if the user
created it and no later line they logged themselves, started by now, follows
it: one they logged time after was left behind, not left running, and stays
as it is.

* With a timer running, the item shows its elapsed time, and its panel the
  task and its project; *Stop* ends the timesheet line. A timer on a project
  with no task, such as *Start work* on a project form leaves, shows the
  project and the description of its line instead, with no task to open; a
  description over 200 characters is cut to 200, the last an ellipsis (…).
  Where more than one runs, the panel shows the one started last, and
  once it is stopped the next. The timer is the user's own running line,
  shown and stopped also where the rules on timesheet lines hide it from
  them (they unfollowed its task, or were taken off the project's team),
  where they cannot read its project or no longer read its task, and where
  its project had *Timesheets* turned off after it started. In a project
  with *Timesheets* on, a line is the user's by its *User*, whoever logged
  it: a line of no hours with a start time that a timesheet approver logs
  for them, even in a project they cannot read, shows as their timer, with
  its project and description, and they can stop it. With *Timesheets* off,
  only a line they created themselves runs, as above. A timesheet approver
  or administrator stops only their own timer here. The task's name opens
  the task only where they read it in the companies selected in the browser
  tab.
* With none running, the panel lists the user's open tasks of projects with
  *Timesheets* on, the most recently logged first, five at a time with
  *Show more* for the rest. A task is open until its state is *Done* or
  *Cancelled*, as Odoo's *Open* filter reads it: one left open in a folded
  stage is listed. Each shows the name of its project, even a project the
  user has no access to. *Start timer* on one stops every timer of the user
  and starts a timesheet line on the task, for the user's employee in the
  task's company, or in their *Default Company* for a task without a
  company, which Odoo leaves on a task of a project without one. A task
  whose project had *Timesheets* turned off since the list was loaded is
  refused.

The panel is 340 pixels wide: a long task or project name is cut short on
its line. On a touch screen it opens as a sheet at the bottom of the
screen, as wide as the screen; on a phone the item shows its icon, and the
elapsed time while a timer runs, without the *Timelog* label.

The item does not ask the server on a clock. The server tells the browser
over the bus when a running timer of the user starts, ends or moves to
another task, user or time, whoever changes it, and the tabs on screen load
it at once. A hidden tab
loads it when it is shown, and so does a tab shown again after more than
ten minutes. While the panel is open, the change waits until it closes. A
load the server did not answer is tried again after a minute.

In a project visible to *Team members only*, the rule of *Timesheets /
User: own timesheets only* lets a user log time only as a team member of
the project or a follower of the task. Where a line is refused and the user
does not follow the task, such as an assignee off the team who unfollowed
it, *Start timer* makes them follow the task again and starts the timer:
they get the notifications of the task again, as any follower does, until
they unfollow it. A start that fails changes nothing: the stopped timers
run on and the follow is taken back. *Start work* on a task form and
*Resume work* on a timesheet line of a task (``hr_timesheet_time_control``)
do the same. Their *Previous timer* is the user's own running timer, also
one the rules hide from them or one on a project with no task, and it ends
on the start; where more than one runs, they ask, as
``hr_timesheet_time_control`` does, to stop them first, from the Timelog or
with *Stop* on each running line of the user's timesheets. A line added by
hand in the task's *Timesheets* tab does not follow the task again: it
stays refused until the user follows the task from its chatter.

The time controls of ``hr_timesheet_time_control`` on task and project
forms find the user's running timer also on a project the user cannot read
(from a task form), and where the rules on timesheet lines hide it from the
user (they unfollowed its task while it ran): the form shows *Stop work*,
which ends it.

Where a task or a project has a key (``key``, from ``project_ai_driven``),
the task shows it and the project reads *KEY - name*.
