Plan a task
~~~~~~~~~~~

* The **Planned Dates** of a task are a date range above its Deadline on
  the task form; show the planned start and end in the task list from its
  optional columns.
* A task with active sub-tasks shows its planned dates read-only: plan its
  sub-tasks and the task follows them.
* In an AI-driven project the **Deadline** follows the planned end: when a
  task gets a planned end or its planned end really changes, by hand, in
  the Gantt chart or from its sub-tasks, its Deadline becomes that end, the
  same moment for every user whatever their time zone. A task
  moved into an AI-driven project with a planned end gets that Deadline
  too. Nothing else moves the Deadline: not a stage change, not a start
  moved alone in the Gantt chart, not a change to a sub-task that leaves
  its parent's planned end where it was, not the same planned end saved
  again. A Deadline you set by hand, alone or together with the planned
  end, stays until the planned end changes again.
  On the task form the Deadline changes as you edit the planned end, and
  so does that of a task in its row of the *Sub-tasks* or *Blocked By*
  list where the list shows a planned end, which the stock lists do not.
  Changing the planned end back sets the Deadline to that end
  again, not to a Deadline you had set by hand; a Deadline you type after
  the planned end is the one saved.
  Changing the Deadline alone leaves the plan where it is, and clearing
  the planned end leaves the Deadline. In other projects the planned end
  does not change the Deadline.

Work the backlog
~~~~~~~~~~~~~~~~

**Project > Planning > Backlog** opens the Backlog-stage tasks of your
Default Dashboard Project (of every project when it is archived or you do
not read it in the companies selected in the switcher), filtered on
*Unassigned*; remove that filter to see assigned tasks too. Reorder by
drag, filter *My Tasks*, *Blocked* or *Overdue*, and group by Assignee,
Start Date, Project or Type. To assign a task, open it.

Team Dashboard
~~~~~~~~~~~~~~

**Project > Planning > Team Dashboard** shows the companies selected in the
company switcher; select others there to see their projects, teams and hours.

#. Pick the mode with its button: **Project** (View by Project; type a
   project name), **Manager** (View by Manager; pick the manager and the
   **Depth**) or **Department** (View by Department).
#. Pick the **Period** for the logged-hours figures, or *Custom Range* with
   start and end dates. A week starts on the first day of the week of your
   language (its *First Day of Week*).
#. Read each member card: current task, queue, backlog, estimated and
   remaining hours, hours logged, estimated completion. Click a task to
   open it, or the card's *Closed* button for the member's closed tasks
   and, in Project mode, its *Backlog* and *Kanban* buttons for the
   member's backlog and kanban.
#. In Project mode, switch to the **Gantt Chart** with the chart button
   next to the cards button. Change the **Scale** (Day, Week, Month; the
   Week scale starts each week on your language's first day), page earlier
   or later with the arrows around **Today**, **Group** by user (the
   default), task or stage, press **Show Closed** to include
   completed/closed tasks, add more projects with *Add project…*, and
   press **Export Excel** for an .xlsx (the export always leaves out closed
   tasks).

Opening a task and coming back through the breadcrumb, or switching
between the cards and the chart, keeps the mode, team, period and the
chart as you left them.

Read the Team Dashboard as a record
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Pick a row of ``project.team.board`` by its mode, subject and period, and
name ``data`` among the fields you read::

    search_read('project.team.board',
                [('mode', '=', 'project'), ('project_id', '=', ID),
                 ('period', '=', 'this_week')],
                ['data'])

For a manager use ``('mode', '=', 'manager')`` and
``('manager_user_id', '=', USER_ID)``, for a department
``('mode', '=', 'department')`` and ``('department_id', '=',
DEPARTMENT_ID)``; the periods are ``this_week``, ``last_week`` and
``this_month``. ``data`` holds the dict the screen draws: ``members``, one
card each (current task, queue, backlog, other tasks, hours,
``hours_logged_today``, ``hours_logged_period``,
``estimated_completion``), and ``period_start`` and ``period_end``. In a
task's dict ``planned_hours`` is the task's Allocated Time
(``allocated_hours``, its Estimate) and ``kanban_state`` its ``state``; a
card's ``total_planned_hours`` sums it over the member's open tasks. The
selected companies are those of the call's ``allowed_company_ids``, every
company the reader may select when it names none: they decide the manager
and department rows the reader finds and the hours of those rows. Each row
read with ``data`` costs one dashboard calculation, so read the rows you
need. A read without a field list leaves ``data`` out: it lists the
rows you may open, and ``data`` comes only when you name it.

Plan in the Gantt chart
~~~~~~~~~~~~~~~~~~~~~~~

* Columns: open the **Columns** menu (the columns button) and tick the
  attribute columns to show; hover a column name there or in the header
  for what it holds. On a narrow screen the columns are hidden until the
  window is wide enough for them, or until fewer are ticked. Grouped by
  User or Stage, the column with the same information (Assignees or Stage)
  is not shown.
* Find a task: type its key or part of its name in the search box and pick
  it under *Go to task* (or press Enter for the first one); the chart
  scrolls to its bar, selects it and briefly highlights its row.
* Link tasks: hover the predecessor's bar, or select it (tap it on a touch
  screen), and drag the handle shown just past its end onto the dependent
  task. Click the arrow to enter **Lag, days** and press *Save*, or press
  *Remove* to delete the dependency. A red arrow means the
  dependent task starts too early; move its dates yourself.
* Project Administrators press **Save Baseline** to store the current
  plan; it replaces the project's previous baseline. Press **Show Baseline** to
  compare the plan against it: the baseline is drawn as a thin bar under
  each task bar. When none of the tasks shown has a baseline yet, a warning
  says so and points to Save Baseline.
* Move or resize a bar to replan a task; it moves by whole days. The bar
  of a task planned from its sub-tasks does not move: drag its sub-tasks.
  A move changes only the planned dates the task has (a milestone's start
  and end together). To set the missing date, drag the end of a bar that
  has only a start, or the start of one that has only an end.
* Press **Stage History** to see under each task the stages it went
  through and how long it stayed in each. Every stage change counts,
  whoever made it: a move by a script or an assistant that left no line in
  the chatter shows too. A task older than the stage log with no stage
  change in its chatter shows its current stage alone, from its last stage
  update.
* Open a task with the open icon before its name in the left pane; from
  the keyboard, Tab to that icon, or to a task name under **Unscheduled
  (N)**, and press Enter or Space.
* Expand **Unscheduled (N)**, or press the *tasks without dates* button of
  the legend, to find tasks without any date and open them to plan them.
