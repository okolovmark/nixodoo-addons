On the task form:

* Set **Priority**, **Estimate** (in hours) and **Task Type** next to the
  tags. **Size** shows the size of the estimate and cannot be edited.
* Add the **UAT users**, the people who run the acceptance tests of the
  task, after the Assignees.
* *Checklist* tab: add items, each with an **Assigned to** user, yourself
  unless you pick another, and an optional deadline. You are the reviewer of
  the items you add. A new task or sub-task, from the dialog of its parent's
  *Sub-tasks* tab too, saves with the items added before its first save:
  they are created right after the task, as items added to it once saved.
  The assignee or the reviewer moves an item with the state icons (TODO,
  Waiting, Done, Cancelled), changes its description or gives it another
  assignee. The task's kanban card shows
  your own completion percentage, only when you have non-cancelled items
  assigned to you.
* *Checklist* tab, in a project with Sub-tasks turned on: the assignee or
  the reviewer converts an item into a sub-task with the level-down icon of
  its row, after a confirmation, if they may create a task in the project;
  in a project of invited internal users, only if they follow the project or
  are a Project / Administrator. The item is deleted and the task gets a
  note linking the sub-task.
* *Test Cases* tab: add ordered cases with steps and expected results, then
  give each case its result with the icons of its row; a row offers the
  states other than its own (Passed, Failed, Not run, Waiting, Not
  applicable). **Verified by** and **Verified on** show who gave the last
  Passed, Failed or Disputed. On a phone the tab shows cards with the same
  buttons. Set **Verification** to Judge, Automated test or Demo, and the
  **Automated test reference**, on the form of the case.
* *Holdout Scenarios* tab (project users), after *Test Cases*: the task's
  scenarios with their kind and module, archived ones greyed, and the
  toggle that archives one; then the task's results with their status,
  label, test case and Verified on. Cards on a phone.
* *Technical Solution* tab (AI-driven projects): the **Questions** list,
  then the **Solution**. Add a row per question, with its round and the user
  it is addressed to, and drag the rows into order. Give a row its answer and
  it becomes Answered, stamped with your name and the time; the status of a
  new row follows its answer. Once the row is saved, set it back to Open to
  ask again, or to Dropped when it no longer applies. The Answer column is
  hidden in the list until you show it. On a phone the list shows cards.
* *Pull Requests* tab (AI-driven projects): add the pull requests of the
  task, each with its link, state, merge date and deploy date. A pull
  request already recorded for another task is picked from the list instead
  of being created again. **PR (old value)** shows above the list on a task
  that has one.
* *Sessions* tab (AI-driven projects, project users), after *Pull
  Requests*: the agent sessions that worked on the task, the newest first,
  with their date, who worked them, the session id and the outcome; cards
  on a phone. A row saved with a session the task already lists updates
  that row instead of adding one. Editing a row leaves its date as it is.
* **Resolution** (AI-driven projects), next to the tags: choose it before
  moving the task to a stage that requires one. Code needs a pull request on
  the task; a task that already has one gets Code by itself.
* **Modules** (the project that develops this Odoo, project users), after
  the Resolution: the installed modules the task touches, as tags bearing
  their technical names. Type a technical name or a title to pick one; only
  installed modules are offered, and *Search More...* lists them by
  technical name and title, cards on a phone. A module that is not installed
  is refused, and the refusal names it. A module uninstalled after it was
  added stays on the task, which still saves with it. Search tasks by
  **Module**, with a technical name or a title.
* **Task Type** and **Estimate** (AI-driven projects): set both before
  moving the task to a stage that requires them. The refusal names what is
  missing. Changing the Estimate, in any project and also as *Allocated
  Hours* on the Timesheets tab, empties the task's Estimate Coefficient.
* **Actual Hours** (AI-driven projects), after the Estimate: the focused
  hours the task took to done, in hours and minutes, waits on other people
  left out. Fill them before moving the task to a stage that requires them;
  logged timesheets do not fill them.

In the kanban view of an AI-driven project, the quick create of a column
shows **Task Type** and **Estimate** after the assignees. In a column whose
stage requires them, fill both, the Estimate above zero, before adding the
task; elsewhere they may stay empty. When the quick create is refused, the
full form of a new task opens with the title typed.

An image pasted or dropped into a text of a task, of a question row or of a
test case becomes an attachment of the task when the record is saved: it
shows among the attachments of the task's chatter, and the text shows it
from there. The same image pasted again on the task links the attachment it
has. A duplicated task gets its own copies of the images and of the files
its texts link.

The **Development** menu of the Project app lists Checklist, Test Cases,
Task Notes and Pull Requests under the heading **Task records**, and
Holdout Scenarios, Holdout Results and Judge Runs under the heading
**Acceptance**.

**Project > Development > Checklist** lists the checklist items of the
tasks you can read in the selected companies, opened on your own TODO
items. Group by project, task, user or status. **Convert to Sub-task**, in
the header of an item's form, converts it as the icon of its row does, then
opens the sub-task in place of the breadcrumbs.

**Project > Development > Test Cases** lists the test cases of the tasks
you can read in the selected companies, opened on the ones Not run: a list,
cards on a phone. Filter on Not run or Failed, group by project, task,
status or verification. The header of a case's form gives it its result
with the same buttons, next to its status bar: Not run, Passed and Failed,
and the status of the case when it is another.

**Project > Development > Holdout Scenarios** lists the scenarios of the
tasks you can read: a list, cards on a phone. Filter on Task scenarios,
Module library or Archived, group by kind, module, project or task. A
library scenario needs its **Module**, picked among the installed ones.

**Project > Development > Holdout Results** opens on the results Failed and
not labelled. To label one, open it, read its scenario and its
**Comments**, and set **Label**: Real bug when the scenario caught a
defect, Invented requirement when it asks for what the task does not
require. The label stays on the result in later runs. Filter on Failed or
Disputed, group by status, label, kind, module or task. The status bar of a
result sets Not run, Passed or Failed; its scenario and task are fixed once
it is saved.

**Project > Development > Judge Runs** lists the runs of the acceptance
judge, the newest first: a list, cards on a phone. Filter on First of its
round, group by week.

**Project > Development > Pull Requests** lists the pull requests of all
tasks, the newest first: a list, cards on a phone. Search by URL,
repository or task, filter on Open, Merged, Closed or No State, group by
repository or state. On the form of a pull request, set **State**, **Merge
Date** and **Deploy Date** when it is merged and deployed.

**Project > Development > Task Notes** lists the internal notes of the
tasks you can read, archived tasks included, the newest first: a list,
cards on a phone. A note of files alone is listed; a message to one user
and a change of tracked fields without a note are not. Filter on a
category, search by contents, task or author, and group by category or by
task: a task's group bears its current name, and the categories come in the
order of the filters, the notes without one last. A note opens read-only
with its files, and **Open Task** opens its task. Nothing is created, changed or deleted from this menu.

On the task form, the **Notes** button counts the notes of the task and
opens them in the same list. It shows once the task has a note.

To give a note a category, log it on the task with the category in bold as
its first words, alone in the bold or followed there by a dash, a colon, a
slash, a plus or an opening parenthesis: **Design Decision** - keep the
flow; **Progress: 2/3**.

A tool that writes over RPC sets ``pr_uri`` on the task to the link of the
pull request, one link per write, or ``resolution`` to ``data``,
``configuration`` or ``no_change`` when there is none. A write of another
link adds a second pull request to the task. The estimate is written to
``planned_hours`` and the type to ``task_type``; a ``tshirt_estimate`` sent
with them is ignored. The estimate is a finite number: a NaN or an infinity
is refused, in any project.

A tool that estimates a task calls ``get_estimate_coefficient`` on
``project.task`` with the ids of the task's tags, its ``task_type`` and the
ids of the users who will do it, then writes the anchor price times the
returned ``coefficient`` to ``planned_hours`` and that coefficient to
``estimate_coefficient``, in one write. Over XML-RPC, for a task tagged 3 and
7, of type Feature, for user 12::

    models.execute_kw(
        db, uid, password, "project.task", "get_estimate_coefficient",
        [[3, 7], "feature", [12]],
    )
    # {"coefficient": 1.4, "count": 30, "level": 2,
    #  "task_keys": ["PROJ-41", "PROJ-38", ...]}

``[]`` and ``False`` stand for no tags and no type. When the task is done,
the tool writes its focused hours to ``actual_hours``, in the write that
moves it to a stage that requires them or before it.

A tool that writes an Estimate not priced from the anchors leaves
``estimate_coefficient`` out. A task created without it has none, and a
write that changes ``planned_hours`` without it empties it on each task
whose Estimate changes; the same Estimate written again keeps it. Writing
``0`` or ``False`` to it empties it too.

A tool that records the modules of a task over RPC, as a project user, first
reads ``develops_this_odoo`` on the task and goes on only when it is
``True``: on a task of any other project the form hides the modules, but
its project does not stop a write of them. It finds their ids with
``search_read`` on ``ir.module.module``, the domain
``[("name", "in", <technical names>), ("state", "in", ["installed",
"to upgrade", "to remove"])]`` and the field ``name``, then writes
``module_ids`` on the task with one ``(4, <module id>)`` command per module:
the modules already on the task stay as they are. A write that adds a module
that is not installed is refused as a whole. It reads the technical names from
``module_names``: sorted, separated by ``", "``, ``False`` when the task has
no module.

A tool that keeps a checklist over RPC creates ``project.task.checklist.item``
records with ``task_id``, ``name`` and ``user_id``, which defaults to the
tool's own user, and reads the items of a task from ``checklist_item_ids``.
Items sent with ``Command.create`` in the ``checklist_item_ids`` of a task
being created are created right after the task, with the access rights of
the calling user: a portal collaborator gets an access error. It moves an
item by writing ``state`` (``todo``, ``waiting``, ``done`` or
``cancelled``) as the item's assignee or reviewer. It reaches only the items
of the tasks its user can read; without ``allowed_company_ids`` in the
context, those of all the user's companies.

It converts items into sub-tasks with ``action_convert_to_subtask``, each
into a sub-task of its own task, as the assignee or the reviewer of every
item who may create a task in its project under the record rules of tasks:
a refusal of one leaves them all. ``can_convert`` tells whether its user may
convert an item under these rules; the stage rules of the first stage, the
email address the note needs and a rule on a field Odoo computes only once
the task is created are checked by the conversion only.
The method returns ``True``. ``action_convert_to_subtask_open`` converts one
item and returns the window action of its sub-task, the id in ``res_id``.
The note on the task is posted in the name of the tool's user, who needs an
email address even with ``mail_auto_subscribe_no_notify``; that key silences
the assignee's notice.

A tool that keeps the questions of a task over RPC creates
``project.task.question`` records with ``task_id`` and ``question``, and
``round``, ``addressed_to_id`` and ``answer`` when it has them, and reads the
rows of a task from ``question_ids``. It answers a row by writing
``answer``; ``state`` takes ``open``, ``answered`` or ``dropped``. A create or
write that makes a row Answered fills ``answered_by_id`` and ``answered_on``
unless it sends them. It reaches only the rows of the tasks its user can
read.

A tool that records an agent session on a task over RPC, when the session
closes, creates a ``project.task.session`` record with ``task_id``,
``session_id`` and ``outcome``: one ``create`` per task, without a search
first. The first call for a task and session creates the row, with
``user_id`` the tool's user and ``date`` now unless it sends them. A later
call for the same pair updates that row and returns its id: ``date``
becomes now unless the call sends one, and ``user_id`` and ``outcome`` stay
unless it sends them. A batch ``create`` returns one id per values, in
their order, the same id where a pair repeats. ``Command.create`` in the
``session_ids`` of a task updates the same way. It reaches only the rows of
the tasks its user can read: a create on another task raises an access
error. It reads the sessions of a task from ``session_ids``.

A tool that gives test case results over RPC writes ``state`` on
``project.task.testcase``, and reads the result from it: ``not_run``,
``passed``, ``failed``, ``waiting``, ``disputed`` or ``not_applicable``. A
create or write of ``passed``, ``failed`` or ``disputed``, a create that
takes one from ``default_state`` in the context included, fills
``verified_by_id`` and ``verified_on`` unless it sends them. It sends
``verification_kind`` (``judge``, ``manual``, ``automated`` or ``demo``) and
``test_reference`` with the result: only the buttons set ``manual`` by
themselves. ``not_run`` clears ``verified_by_id``, ``verified_on`` and
``verification_kind``, also when the call sends them: a case prepared with
its ``verification_kind`` is created without ``state``. A case made from a
failed holdout scenario is created with ``is_from_holdout`` ``True``.

A tool that writes holdout scenarios creates ``project.holdout.scenario``
records with ``task_id``, ``name``, ``steps_to_execute`` and
``expected_results``. A library scenario adds ``kind`` ``library`` and
``module_id``, an installed module; its ``task_id`` is the bug task. The
scenarios of a task, archived ones included, are its
``holdout_scenario_ids``.

A tool that runs them records each run on ``project.holdout.result``: the
first run of a ``scenario_id`` on a ``task_id`` creates the result, a later
run writes it, and a second create for the pair is refused. ``state`` takes
``not_run``, ``passed``, ``failed``, ``waiting`` or ``disputed``, stamped as
on a test case, and ``comments`` holds the evidence. For a failure it shows
the developer, it creates the test case on the same task with
``is_from_holdout`` and writes its id to the result's ``testcase_id``. The
results of a task are its ``holdout_result_ids``. ``label`` (``real_bug`` or
``invented``) is the maintainer's.

A tool records a run of the acceptance judge by creating a
``project.judge.run`` with ``task_ids``, ``session_id``, ``is_round_first``,
the counts ``passed``, ``failed``, ``not_run``, ``waiting``, ``disputed``
and ``from_holdout``, ``tokens`` and ``duration_seconds``; ``cases`` is the
sum of the five result counts.

A project user reads the acceptance metric of a window with
``get_acceptance_metric("2026-11-01", "2026-12-01")`` on
``project.judge.run``: from the first date up to, not including, the second,
in UTC; both are required. Judge runs count by their creation, test cases
and results by Verified on, holdout hits by the creation of their case. It
returns a dictionary; a ratio of nothing is ``None``:

* ``judge_runs``, ``judge_tokens_per_run``, ``judge_seconds_per_run``;
* ``round_first_cases`` and ``round_first_failed``, the cases of the runs
  First of its round and those failed, and ``judge_overturned_per_100``,
  the failed per 100 of them;
* ``judge_cases``, the test cases verified with Verification Judge;
  ``disputed_cases``, the test cases verified Disputed, whatever their
  Verification; ``holdout_hits``, the test cases created From holdout;
* ``labeled_failures``, ``real_bugs``, ``invented`` and
  ``unlabeled_failures``, the Failed results by label;
  ``scenario_precision``, the real bugs over the labelled failures;
  ``disputed_scenarios``, the Disputed results;
* ``blocking_bar_met``, true at 10 labelled failures or more, two thirds of
  them real bugs or more;
* ``judged_task_ids``, the tasks of the runs, archived ones included.

A tool reads the notes of one category of a task with ``search_read`` on
``mail.message``, the domain ``[("task_id", "=", <task id>),
("note_category", "=", "design_decision")]`` and fields such as ``date``,
``author_id`` and ``body``. ``note_category`` takes ``requirement_change``,
``design_decision``, ``bug_fix``, ``review_fix``, ``user_feedback``,
``progress``, ``revised`` or ``deploy``. It reaches the messages its user
can read. It gives a note a category by posting it on the task with
``message_post``, ``subtype_xmlid`` ``mail.mt_note`` and a body that opens
with the category in bold, in a paragraph:
``<p><b>Progress</b> - in review</p>``. A body of more than one node that
opens with an inline tag and holds no block tag, such as
``<b>Progress</b> - in review``, is stored inside a ``<span>`` and gets
its category too. A grouped read
(``read_group``) of messages takes a project user, ``("is_task_readable",
"=", True)`` in the domain and group-bys among ``note_category``,
``task_id``, ``author_id``, ``date``, ``model``, ``message_type`` and
``subtype_id``.

The stage log has no view and no menu. A system administrator reads
``project.task.stage.log`` over RPC: the rows come ordered by date, each
with ``task_id``, ``previous_stage_id``, ``stage_id``, ``stage_name``,
``date``, ``user_id`` and ``source`` (``live``, ``tracking``, ``stage_date``
or ``creation``). The log holds the stages of every task, so code that
shows it to other users reads it with ``sudo()``, for the tasks those users
can read.

A tool that writes a text over RPC may send its images inline, as
``<img src="data:image/png;base64,..." data-filename="...">``: the create or
write makes each an attachment of the task, and a read of the text gives the
``/web/image/<id>?access_token=<token>`` link in its place. To show an image
or link a file of another task in a new task, question row or test case, it
sends the ``/web/image/<id>`` or ``/web/content/<id>`` link as it read it,
access token included: the new record gets its own copy.

A migration or an ``odoo shell`` script moves the inline images of texts
saved before 16.0.2.13.0 with
``_move_inline_images_to_attachments(dry_run=False, store=True)`` on the
tasks, a private method that RPC cannot call. It covers the texts of the
tasks and of their question rows and test cases, and returns ``records``
(the tasks and rows whose texts change), ``images`` (the attachments
created), ``bytes`` (their size before core resizes them) and ``texts``
(``{record: {field name: new text}}``). An image core cannot read stays
inline and counts nowhere, and one the task already has is linked and not
counted.

* ``dry_run=True`` creates and changes nothing, counts as a run would, and
  returns empty ``texts``.
* ``store=False`` creates the attachments and leaves the texts to the
  caller, which can store them by SQL to keep ``write_date`` and
  ``write_uid``; the default stores them as a save does, which updates both.
  A returned text the caller does not store keeps its inline images, and
  the next run links the attachments this one created.

An agent or a tool reads a whole task with one read that names the brief:
``read([<task id>], ["brief"])`` on ``project.task``, or ``search_read`` with
``["brief"]`` as its fields. A read that names no fields, ``read()`` or a
``search_read`` without fields, leaves the brief out, so that it does not
compute one brief per task it returns; a read of several tasks that names
``brief`` computes one brief each. The brief holds what the tool's user may
read, and a task they cannot read raises an access error.

The rows of the brief carry the ids a tool acts on: ``### Question <id>``
for a question row, ``- <id> <state>: <description>`` for a checklist item,
``### Test case <id>: <name>`` for a test case, and ``(attachment <id>, ...)``
in the attachments list. A pointer in a text names an ``ir.attachment``:

* ``![image: <name>](attachment <id>)``, or ``![image](attachment <id>)``,
  an image;
* ``[file: <name>](attachment <id>)``, or ``[file](attachment <id>)``, a
  bare link to a file;
* ``[<link text>](attachment <id>)``, a link with a text of its own.

The tool reads the file it needs from ``ir.attachment`` by that id, under
its own rights. ``\[image not yet moved to an attachment\]``, which renders
as the bracketed text, stands for an inline image of a text saved before
16.0.2.13.0. Notes older than the last
10 are read with ``search_read`` on ``mail.message``, as above. The help
text of the field is the reference for the tokens and credentials removed
from urls, and for the forms that may keep them.
