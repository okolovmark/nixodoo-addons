A team's work in Project at a glance: a **Team Dashboard** of workload
cards per member, readable as records too (``project.team.board``), a
multi-project **Gantt chart** with dependency lags, baselines and the
stage history of tasks, a **Backlog** list, planned dates of a task that
roll up from its sub-tasks, and, in an AI-driven project, a Deadline that
follows the planned end. It builds on ``project_ai_driven`` (task type,
key, size, modules of a task, stage log) and on ``hr_timesheet`` (logged
hours, employees).

Stages (``project.task.type``) gain two flags: **In Progress Stage**
(tasks there are being worked on; the dashboard picks a member's current
task from them) and **Backlog Stage** (tasks there form the backlog).

**What counts**

* A task is closed when its state is Done or Cancelled, as in Odoo; a
  folded stage closes nothing. The cards, the Backlog and the baselines
  take open tasks only, and so does the Gantt chart unless *Show Closed* is
  on.
* Task templates and the sub-tasks under them are left out everywhere.
  Project templates are not offered in the project pickers, and the tasks
  of project templates and tasks without a project are left out of the
  Manager and Department modes and of the Backlog.
* Every day a user sees is a day in the viewer's time zone (UTC when none
  is set): today, what is overdue, the dates on the cards, in the Gantt
  chart and in the Excel export, and the day a deadline-only task is drawn
  on. A member's hours logged *Today* count on the member's own day, the
  one Odoo dates their timesheets on: their time zone, else UTC. Their
  estimated completion starts from their day in their employee's time
  zone, else their own, else UTC.

**Planned dates and sub-tasks**

A task has a planned start and a planned end (``planned_date_start``,
``planned_date_end``, date and time), shown as **Planned Dates** before the
Deadline on the task form and, hidden by default, in the task list. A task
without sub-tasks keeps the planned dates it is given, and none until it is
given some: assigning or closing the task sets none of them. An end before
the start is refused. A task created from a template gets no planned dates.

A task with active sub-tasks takes its planned start and end from them: the
earliest and the latest planned date of those sub-tasks, or no dates while
none of them is dated. Archived sub-tasks are ignored, and the roll-up
climbs every level (Milestone > Task > Sub-task). Such a task is flagged
``is_planned_from_subtasks``: its planned dates are read-only on the task
form and list, and a write that changes them is refused with a message to
change the sub-tasks instead.

**Deadline**

In a project flagged **AI-driven Project** the Deadline of a task becomes
its planned end, date and time, a rolled-up one included, when the planned
end or the project differs from the plan the Deadline last followed. Each
task records that plan in ``date_deadline_planned_end`` and
``date_deadline_project_id``; a Deadline written by hand records the
current plan, so it stays until the plan changes. Elsewhere, and on a task
without a planned end, the Deadline stays as it is. The task form and its
*Sub-tasks* and *Blocked By* lines carry the plan, so the Deadline follows
the planned end as it is edited there. Installing or updating the module
fills the plan of each task with its current planned end and project, and
changes no Deadline.

**Backlog**

**Project > Planning > Backlog** lists the open tasks in a Backlog stage
with Key, Task, Task Type, Priority Level, Size, Assignees, Deadline (the
planned end), Estimate (h) and Tags; Project, Stage, Start (the planned
start) and Modules are optional columns. A row is red once its planned end
is past and grey while the task is Waiting. Filters *My Tasks*,
*Unassigned*, *Blocked* (Waiting) and *Overdue* (planned end before today),
groupings by Assignee, Start Date, Project and Type. Project users also
search it by **Module**, a module's technical name or title, as in the task
search of ``project_ai_driven``. It opens filtered on unassigned tasks and
on the user's **Default Dashboard Project**, when that project is neither
archived nor a project template and the user reads it in the selected
companies. **Estimate (h)** is the task's **Estimate**
(``allocated_hours``), and **Size** the size ``project_ai_driven`` computes
from it.

**Team Dashboard**

**Project > Planning > Team Dashboard** is a client action with three
modes:

* **Project**: one card per user assigned to an open task of the project,
  plus an *Unassigned* card for its open tasks nobody is assigned to. Only
  this mode offers the Gantt chart.
* **Manager**: cards for the users below a manager (the viewer by default)
  in the employee hierarchy, down to a chosen depth (1 to 5 levels or all),
  across every project.
* **Department**: cards for the users of a department (the viewer's by
  default), across every project.

In the Manager and Department modes only members with an open task get a
card, and each card lists the projects of the member's tasks.

Each card shows the member's current task (the most recently updated task
in an In Progress stage), the queue of other in-progress tasks, the
backlog, other open tasks, the open task count, estimated and remaining
hours, hours logged today and in the selected period (This Week, Last
Week, This Month, Last Month or a custom range; a week starts on the first
day of the week of the viewer's language), and an estimated
completion date (ETA). The hours logged are the member's timesheets on the
project in Project mode, and their timesheets of the selected companies in
the Manager and Department modes. A user whose rights open no timesheet
opens the Project mode too, on cards without the hours logged today and in
the period. The ETA plans the remaining hours on the working schedule of
the member's employee (the company's when the employee has none) with
leaves taken into account, and falls back to 5.7 hours a day, every day,
when there is no employee or no schedule. The date of a task on a card is its planned end, labelled
Deadline, red with *(OVERDUE)* once that day is past. In Project mode buttons open the project's form, its
unassigned backlog, its tasks and the viewer's tasks in it; a card opens
the member's backlog and kanban (Project mode) and closed tasks.

An error answer, such as a team not found, shows in place of the cards;
the toolbar and the filters stay for another pick.

The dashboard keeps its mode, team, period and view, and the Gantt chart
its settings and the window it shows, across a switch between cards and
chart and a return through the breadcrumb.

Users carry a **Default Dashboard Project**, editable from their
preferences, where project templates are not offered; the dashboard and
the Backlog open on it while the user finds it among the active projects
of the selected companies that are not templates, the dashboard otherwise
on the first project found.

**The Team Dashboard as a record**

A reader that can only search and read records, such as an agent behind
an Odoo connector, gets the numbers of the screen from
``project.team.board`` (*Team Dashboard board*). It stores nothing: its
rows are an SQL view of one row per active project that is not a project
template, per manager (an active user whose employee manages another
active employee) and per active department, each in three periods, *This
Week*, *Last Week* and *This Month*. A row has:

* ``name``: the project, manager or department and the period, e.g.
  "Website · This Week"; a department by its own name, not its complete
  name;
* ``mode``: ``project``, ``manager`` or ``department``;
* ``project_id``, ``manager_user_id`` or ``department_id``: the row's
  subject, set for its mode only;
* ``period``: ``this_week``, ``last_week`` or ``this_month``;
* ``data``: exactly what the screen shows for that subject and period,
  computed when it is read and never stored. It is the result of the
  screen's own call (``get_team_dashboard_data``,
  ``get_team_dashboard_by_manager`` with all levels, or
  ``get_team_dashboard_by_department``) for the period's first and last
  day: the screen's week, seven days from the first day of the week of
  the reader's language (the context language), and the month from its
  first to its last day, on the reader's today in their time zone. The
  member cards, today's and the period's logged hours and the estimated
  completion are in it, with every day counted as on the screen.

A user finds and reads only the rows they open on the screen; the others
are left out of searches, counts, groups and name searches, and reading
one by its id raises an access error. A project row follows the project's
own access (its visibility and team members, or its members when it is
Public or Private); a manager row is the user's own
or that of a manager below one of their employees; a department row is
that of the user's department or one they manage. Timesheet approvers,
every project manager among them, and HR officers find every manager and
department. Either way a manager or a department of a company the user
has not selected stays hidden, the user's own manager row aside, and the
screen does not open it either. A user who may not read timesheets finds
the project rows as well, with ``false`` for ``hours_logged_today`` and
``hours_logged_period`` in their ``data``. Reading every field of a project computes no dashboard, as the
board is a model of its own, and a read of the board naming no fields
lists its rows without ``data``. The design record is
``docs/adr/0016-the-team-dashboard-is-a-record-of-a-sql-view-with-its-data-computed-on-reading.md``
in this repository.

**Gantt Chart**

The **Gantt Chart** plots, for the selected projects the user can read,
the tasks that have planned dates or a deadline, with their ancestors, on a
timeline: Day, Week
or Month scale paged a month at a time (a week on Day, a quarter on
Month), *Fit All* and *Today*, grouped by user (the default), by task or by
stage, *Show Closed* to add the Done and Cancelled tasks, faceted search
(Assignee, Task, Key, Stage, Type) with a jump to any shown task by key or
name, several projects at once. A task with a single planned date gets a
one-day bar, and its tooltip shows that date alone. Bars take the colour
of their stage (grey for a stage whose loaded tasks are all closed, legend
built from the stages shown) and show the task's progress; an open task
whose bar ends before today gets a red outline. Grouped by user, a bar
whose planned dates overlap another task of the same person (a task and
its own sub-tasks do not count) gets a red dashed outline, unless it is
overdue, and its tooltip names the tasks it overlaps; the legend's
*Overlap* entry explains the outline. Dependencies are drawn as orange
elbow connectors from the predecessor's end into the successor's start.
**Export Excel** downloads the chart as it is drawn. The chart is drawn
with vis-timeline 7.7.0, which the module ships
(``static/lib/vis-timeline``, MIT License) and loads on the first chart
shown; the library injects its own styles.

* **Attribute columns**: next to the task name the left pane shows
  **Priority**, then the columns the user ticked among Assignees, Start,
  End, Estimate, Spent hours, Progress, Stage, Size, Task Type and Tags, in
  this order, as a fixed-width grid with a header row; hours and progress
  are right-aligned.

  * Start and End are the task's planned start and end as days of the
    viewer's time zone, empty where the task has none, as on a task with
    only a deadline. End is red once past on an open task.
  * Progress is the hours logged on the task and its sub-tasks against its
    Estimate, at most 100%; 0% without an Estimate.
  * Priority, Size and Task Type read as on the task form, in the viewer's
    language.

  The choice is stored per user (``res.users.gantt_columns``); Assignees,
  End, Estimate, Spent hours and Stage are on by default. A stored
  ``deadline``, a column the chart had before, shows End. Columns are
  shown only while their total width plus 140 px for the task name fits in
  60% of the chart width (the default ones need a chart 1100 px wide, all
  of them about 1810 px); otherwise they are hidden, Priority too. The
  pane re-measures after a window resize or a column change. A cell
  tooltip reads "<Column>: <value>"; a header tooltip explains the column.
  The column that repeats the grouping is left out: Assignees in Group by
  User, Stage in Group by Stage; its checkbox is greyed out there but
  keeps the stored choice.
* **Search**: the chart shows only the tasks that match every search, and
  the legend only their stages; a stage keeps its colour. A matching
  sub-task whose parent does not match is a top-level row labelled
  "sub-task of <parent key>". Grouped by user, a task is drawn under the
  assignees an Assignee search names, under all of them without such a
  search or when it names no single one.
* **Excel export** (``project.gantt.excel``): the .xlsx file holds every
  row of the chart in its order, also the rows of a collapsed group and
  those out of view: the grouping with its headers, the search, *Show
  Closed*, the *Stage History* rows, and *Unscheduled (N)* at the end. It
  is named after the first of the projects the user can read.

  * Columns: Key and Task, indented by level (up to 15), Project, Parent
    (the key of the parent task), then the columns of the chart, also the ones a narrow chart hides, then
    Baseline Start and Baseline End with *Show Baseline*. End is red once
    past on an open task; a *Stage History* row has the days of its visit.
  * Time columns: a day, a week or a month each, as the chart's scale,
    from one before the first day to one after the last, under their month
    (their year at Month), named in the user's language. A week starts on
    the first day of the week of that language and is cut at the 1st of a
    month, as on the chart. Today's column is marked.
  * Bars: in the colours of the stages, with the legend above the header,
    outlined red when overdue; a diamond where the chart draws a point;
    the baseline as a line under the bar. A bar fills every column it
    touches.

  The browser sends the rows and time columns it drew to
  ``project.project.export_gantt_excel``, which checks them, leaves out the
  tasks the user cannot read and takes the values of the chart's columns
  from the tasks. A chart of more than 50,000 rows, or of more columns than a sheet
  holds, is refused with a message.
* **Excel import** (``project.gantt.import``): **Import Excel** reads a file
  laid out as the export, changes the tasks of its rows with a Key and
  creates one for each row without. It deletes nothing. The dialog also has
  a blank template.

  * Offered to a Project Administrator, to the manager of a project of the
    chart and, in a project in the *Public* or *Private* mode, to its
    members with the role Admin. A row that changes a task of a project the
    user does not manage is an error. The user's own access rights hold.
  * Columns read: Task, Priority, Assignees, Start, End, Estimate h, Stage,
    Task Type, Tags and Parent, and Project for a new task. The others and
    the time columns are only for reading; the dialog names columns it does
    not know. A column missing from the file is left alone; a new task
    without assignees in the file is assigned to nobody.
  * Only the cells changed since the export are written: the exported file
    holds the exported values in a hidden sheet, ``gantt_source``. A cell
    changed in the file and in Odoo is a question, *Take the file's* or *Keep
    Odoo's*. A file without that sheet is compared with Odoo as it is now,
    and a row of it with only a name and dates is a question: a new task, or
    the heading of a group.
  * The preview shows new and changed tasks as the import leaves them, old
    value next to new, and how many other tasks get new dates: those
    auto-scheduling moves and the parents of changed tasks. It makes the
    changes and undoes them, so it meets the checks of the import; only a
    cell with an open question is checked on the import itself. A preview
    sends no message and takes no task key.
  * All or nothing: with an error in one row, given with its number, nothing
    is imported. A new task named as an open one of the same project and
    parent is a question, *Skip the row* or *Create the task*. A key in more
    rows than the export wrote, as in a copied row, is an error.
  * People are found by name, login or e-mail; stages, task types, tags and
    priorities by name. A name that is not known, or that fits several, is an
    error; none is created. A parent is found by its key, or by its name
    among the open tasks and the new ones of the file; it is of the same
    project. An emptied Task, Stage or Priority is an error; any other
    emptied cell empties the field. Merged cells, and a formula its program
    saved without a result, are errors, as they would read as empty.
  * A changed Start or End keeps the time of day of the task. A date the task
    did not have starts or ends the working day of its assignees, on the day
    typed as the user sees it. Dates typed for a task that has sub-tasks are
    an error. In a project with auto-scheduling a changed Start is the new
    *Not Earlier Than*, and dependent tasks move once, after the whole file.
  * Up to 2,000 rows and 10 MB. Rows of groups, of the stage history and
    empty ones are skipped, and so are rows nobody changed. 500 changed rows
    take about 20 seconds.
* **Moving bars**: a bar moves and resizes by whole days and keeps the time
  of day of its dates. A move writes only the planned dates the task has;
  a resize that drags the edge of a missing date sets it. The bars of
  deadline-only tasks, of tasks planned from their sub-tasks and of tasks
  the user cannot write do not move.
* **Dependencies**: dragging the link handle, shown just past the end of a
  hovered or selected bar and wider on a touch screen, onto another bar
  makes the second task depend on the first (core ``depend_on_ids``). Both
  tasks need a project with Task Dependencies on. Clicking an arrow opens a
  popover to set its dependency lag or remove the link.
* **Dependency lag** (``project.task.dependency.lag``): working days per
  dependency, zero or more; no row means lag 0. They are the days the
  assignees of the dependent task work, as in *Auto-scheduling*: after an
  end on Thursday evening a lag of 2 lets a task start on Tuesday, for who
  works Monday to Friday. A link whose successor starts on an earlier day
  is drawn red with a warning; without a lag it may start on the day its
  predecessor ends. Copying a task keeps the lags of the dependencies that are
  copied with it; removing a dependency removes its lag.
* **Time off**: approved time off and public holidays are shaded behind the
  rows. Grouped by user, a row shows the time off of its person; grouped by
  task or stage, the time when none of the task's assignees works. The
  shade has no reason and no kind of leave, as most users may not read the
  leaves of others. Days off the working schedule are not shaded.
* **Baseline** (``project.baseline`` / ``project.baseline.line``): *Save
  Baseline* (Project Administrators) stores the planned start, planned end
  and deadline of every open task with at least one of these dates, one
  baseline per project shown. The new baseline becomes the project's
  **Active Baseline** (``baseline_id``) and replaces the previous one.
  *Show Baseline* draws it as grey bars under the tasks still in that
  project, and the tooltip shows the shift of the planned end, e.g. "+3 d
  vs baseline". Turning *Show Baseline* on when no task shown has a
  baseline raises a warning pointing to *Save Baseline*.
* **Sub-tasks**: grouped by task, user or stage, a sub-task row is nested
  under its parent's row when both fall in the same group. Otherwise the
  sub-task is a top-level row labelled "sub-task of <parent key>" (its name
  when it has no key), also when the user cannot read the parent, or reads
  it as a follower in a project they cannot read: the label is all the
  chart shows of it.
* **Unscheduled (N)**: open tasks with no planned dates and no deadline are
  listed in a collapsed group at the end of the chart, where a click on a
  name opens the task, and counted in a *tasks without dates* button that
  opens them as a list.
* **Milestones**: Milestone-type tasks and tasks with only a deadline are
  drawn as a diamond on their date (the planned start, the planned end of
  a task that has no start, or the deadline), in the Excel file too. A Milestone shown with its
  sub-task rows and spanning more than one date is drawn as a bar.
* **Keyboard, languages and colours**: the open icon of a task row and the
  names under *Unscheduled (N)* are buttons reached with Tab and pressed
  with Enter or Space; toolbar icons are hidden from screen readers, which
  read the buttons' names. The Week scale starts each week on the first
  day of the week of the viewer's language, and the time axis names the
  months and weekdays in it. In a right-to-left language the chart is
  mirrored: row labels, columns and their header on the right, time
  running leftwards, progress filling from the right, arrows from a bar's
  left end; a row label too long for the sidebar is cut in its name, the
  task key kept whole. Outlines, highlights, the link handle and the
  chart's text and lines take the web client's colour variables.
* **Stage History** (off by default, in every grouping): each task row
  expands into one row per stage visit, in the stage's colour and chained
  by orange connectors. The visits come from the stage log of
  ``project_ai_driven`` (``project.task.stage.log``), which holds every
  change of a task's stage, with or without a line in the chatter, and are
  shown for the tasks the user can see. A row with a stage starts a visit
  at its date and ends the visit before it; a row with no stage only ends
  the visit before it. The history starts at the task's first row. The
  visit a task is still in runs to now; for a Done or Cancelled task it
  ends when its state or stage last changed, never before it starts. A
  deleted stage keeps its name and shares the colour and the legend entry
  of tasks without a stage. A visit shorter than a day is drawn one day
  wide; history rows are read-only. The task row then shows a read-only
  summary bar from the start of the first visit to the end of the last
  one, in the current stage's colour (the planned dates stay in its
  tooltip), and the User grouping outlines no overlap (the legend's
  *Overlap* entry is hidden, as in the Task and Stage groupings). A
  task with no row in the log keeps its own bar.

**Auto-scheduling** (``project.project``, ``is_auto_scheduled``)

In a project with **Auto-schedule Dependent Tasks**, off by default, a task
starts at the first working moment after the tasks it depends on end, and
moves later or earlier with them, whoever moved them and wherever: on the
chart, on a form, by an import. The task keeps the working hours its dates
had when they were chosen, also when a leave has been added since, and the
move goes on down the chain.

* **Working time** is the one of the task's assignees: their employee's
  working schedule, without their time off and public holidays. A moment is
  worked when at least one of them works. Without an assignee, or for one
  without an employee, the schedule of the project's company counts.
* **Not Earlier Than** (``planned_not_before``): a start chosen by hand, on
  the chart or the form, is kept as the earliest one, and shows on the
  form. Clear it to let the task follow its predecessors freely. A task that
  waits for nothing any more goes back to it. Switching
  the project on keeps the start of every open task this way, so only the
  tasks that start too early move; the form tells how many before the save.
* **What moves**: an open task with a planned date, a milestone as a point,
  a task with one date by that date. A task with sub-tasks moves through
  its open sub-tasks, each no earlier than the parent may start.
* **What stays**: a task that has started (an *In Progress Stage* or logged
  hours), a closed one, one with **Schedule Manually**
  (``is_manually_scheduled``), one without dates, and one in a project
  without the switch. Its arrow turns red when it starts too early.
* **What a task waits for**: the planned end of an open task; the moment a
  Done task was closed; nothing for a task Cancelled, archived or without a
  planned end. Of several, the latest decides.
* A task moves also when the user who caused it may not edit it. A note in
  its chatter gives the former and the new dates and the key of the task it
  waits for.
* The tasks that wait for a task do not wait for its copy, nor for the next
  occurrence of a recurring task. A next occurrence starts by its interval.
* Two tasks can wait for each other through their parents, which Odoo does
  not refuse: these stay where they are.

``project_team_dashboard/work_time.py`` counts the working time and
``project_task_schedule.py`` holds the order and the rules; the design
record is
``docs/adr/0023-auto-scheduling-moves-dependent-tasks-in-working-time-project-by-project.md``
in this repository.

Project users reach lags and baselines only through the Gantt methods,
which check their rights on the tasks and projects first. The server
methods of the dashboard and the chart (``get_team_dashboard_data``,
``get_team_dashboard_by_manager``, ``get_team_dashboard_by_department``,
``get_gantt_chart_data``) answer with the keys of the 16.0 branch:
``planned_hours`` carries the allocated hours, ``kanban_state`` the task's
state, and ``progress`` is a percentage. ``get_gantt_chart_data`` adds the
values of the chart's own columns. ``readme/gantt_data_model.puml``
draws the models of the Gantt chart; the design record is
``docs/adr/0015-project-team-dashboard-on-20-0-follows-the-odoo-20-core-where-it-differs-from-16-0.md``
in this repository.
