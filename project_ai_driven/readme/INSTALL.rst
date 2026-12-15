A database needs nothing beyond installing the module. What a database that
has ``project_task_pull_request`` or ``project_key`` installed needs on top
of that is under *Coming from project_task_pull_request* and *Coming from
project_key*. What the install writes to the stage log for the tasks that
exist is under *Filling the stage log*.

Before Odoo sets up the fields, the install (``pre_init_hook``) gives every
message of a task its **Task** (``task_id``), archived tasks included, and
every internal note of a task its **Category** (``note_category``). SQL
creates their two columns in ``mail_message`` where they are missing, each
with a partial index, so that Odoo computes neither field over the messages
of the database. SQL then fills the columns by the rule of the fields,
clears any value a message should not hold, and writes nothing else on the
messages. The two columns are analyzed last, so that the query planner has
their statistics from the start. The server log gets one line with the
number of messages given a task and cleared, and of notes given each
category and cleared.

Odoo then adds the foreign key of ``task_id``, which reads the message table
once. Making the columns and the key locks the message table until the
module is loaded, and a running server waits on it meanwhile: on a large
database, install the module with the server stopped.

Once the data files are loaded, the install (``post_init_hook``):

* gives the projects and the tasks that exist their keys (*Coming from
  project_key*);
* converts the text ``project_task_pull_request`` stored in ``pr_uri``
  (*Coming from project_task_pull_request*);
* fills the stage log (*Filling the stage log*);
* sets to zero the hours (``allocated_hours``) of every task that holds a
  NaN or an infinity, archived tasks included, and recomputes what is
  computed from them: the size, none for zero hours, and with
  ``hr_timesheet`` the remaining hours. A write refuses such hours, so a
  task holding them could not be copied or recur. No tracking message is
  posted; the recompute stamps the last update date of those tasks. The
  server log gets the number of tasks changed.

The install computes the **Size** (``tshirt_estimate``) of the tasks that
exist through the ORM, which writes those tasks. The tasks start without
modules, sessions, Actual Hours and Estimate Coefficient; no stage requires
a type and an estimate or Actual Hours, and no project carries **Develops
This Odoo**: afterwards a Settings administrator ticks it on the AI-driven
project that develops the database. A text saved before the install keeps
its inline images until it is saved again, or until a script calls
``_move_inline_images_to_attachments`` on its task (see *Usage*).

The update to 17.0.2.34.0 has no migration and writes no existing record.
It creates the tables of holdout scenarios, holdout results and judge runs,
and the column ``is_from_holdout`` of test cases. No existing test case is
From holdout, Disputed or verified by Judge.

**Coming from project_task_pull_request**

This module declares ``pr_uri`` on the task and ``pr_required_states`` on
the project and the task under the names, the column and the relation table
of OCA ``project_task_pull_request``, and takes its place. The stages marked
on each project stay marked, the tracking history of ``pr_uri`` stays on the
field, and whatever reads ``pr_uri`` or writes a pull request link to it
keeps working. ``pr_uri`` takes one pull request link and no other text: a
tool that writes a note there for a task without a pull request sets
``resolution`` instead.

The text ``project_task_pull_request`` stored in ``pr_uri`` is converted
when this module is installed (``post_init_hook``):

.. list-table::
   :header-rows: 1

   * - Old value
     - Becomes
   * - one pull request link, whatever the case of its scheme and host, with
       or without spaces around it and a closing slash
     - a pull request on the task, Resolution Code
   * - several pull request links
     - one pull request per link, Resolution Code, old value kept
   * - a pull request link without ``https://``
     - a pull request with ``https://`` added, Resolution Code, old value
       kept
   * - a pull request link with more after the number (``/files``, a commit,
       words) or an invisible character before it
     - the pull request itself, Resolution Code, old value kept
   * - a link that is not a pull request link (commit, branch, repository,
       another site, no repository before ``/pull/N``, a number of more than
       nine digits)
     - no pull request, old value kept
   * - a ``memory://`` reference or any other text
     - no pull request, old value kept
   * - empty
     - nothing

*Old value kept* means the whole text is in **PR (old value)**
(``pr_legacy``). Nothing is guessed: a pull request created by the
conversion has no state, one that already exists is linked as it is, and the
Resolution is set to Code only where it is empty. The same link on several
tasks gives one pull request. Afterwards ``pr_uri`` reads the task's first
pull request, or is empty. Archived tasks are converted too. The tasks are
written by SQL, so their last update date does not change, no tracking
message is posted and no constraint runs. The server log of the install
gives the number of values of each kind.

This module does not depend on ``project_task_pull_request`` and does not
uninstall it. A module that depended on it, or an administrator, uninstalls
it once this module is installed, not before: the fields and the relation
table stay only because this module declares them too. While it is
installed, its constraint requires a non-empty ``pr_uri`` in the marked
stages of every project, AI-driven or not, so a task without a pull request
cannot enter them, whatever its Resolution.

Its code leaves the addons path in the deploy that uninstalls it. While the
code is there, the labels stored for the shared fields are its own, *PR URI*
and *PR Required States*, and they stay until the first update after it is
gone.

**Coming from project_key**

This module declares ``key`` on the project and the task,
``task_key_sequence_id`` on the project and ``url`` on the task under the
names, types, columns and SQL constraints of OCA ``project_key``, and takes
its place. Each project's sequence keeps its code
``project.task.key.<project id>``, its prefix and its next number, and
whatever reads or searches ``key`` keeps working.

This module does not depend on ``project_key`` and does not uninstall it.
While ``project_key`` is loaded it gives the keys as before: both would draw
a number for every task. A module that depended on it, or an administrator,
uninstalls it once this module is installed, in the same run at the
earliest, not before: the columns, the fields and the unique constraints
stay only because this module declares them too. Uninstalled before,
``project_key`` drops the key columns with every project and task key; the
install then gives the projects new keys from their names and numbers every
task from 1, and the keys in messages and commits no longer
lead to their tasks. Take its code off the addons path in the deploy that
uninstalls it: left there, its labels stay in the database until the next
update.

The install (``post_init_hook``) gives the keys a database lacks:

* Each project without a key, archived ones included, gets one from its
  name and a sequence, whether ``project_key`` is loaded or not.
* The tasks without a key of those projects, archived and folded ones
  included, get the next numbers of the project's sequence in the order
  they were created, and the sequence moves past them. One SQL statement
  writes their keys, so their last update date does not change.
* A project that has a key, and its tasks, are left alone: on a database
  where ``project_key`` ran, nothing changes.
* A run with ``test_enable`` gives no keys, since keys are off in a test
  run: install without it, or call ``_set_missing_keys`` on
  ``project.project`` from a shell afterwards.

**Filling the stage log**

The tasks that exist get the past of their stages in the stage log when this
module is installed (``post_init_hook``). One SQL statement inserts the rows
of every task that has none, archived tasks included, and writes nothing on
the tasks:

.. list-table::
   :header-rows: 1

   * - Task
     - Rows
   * - with stage changes of its own in the chatter
     - the stage it was created in, then one row per tracked change, all
       *From the chatter*
   * - the same, when the last tracked change does not end at the stage the
       task is in
     - one more row: that stage, empty for a task that is in none, at the
       last stage update, without a user, *From the last stage update*
   * - in a stage, without such changes, last stage update 2 seconds or more
       after its creation
     - one row at the last stage update, without a user, *From the last
       stage update*
   * - in a stage, without such changes, otherwise
     - one row at its creation, by its creator, *From the creation date*
   * - without a stage and without such changes
     - nothing

The stage a task was created in is the old value of its first tracked
change, when that is a stage. Its row is dated at the creation of the task,
or at that first change when it is dated earlier, and its user is the
creator of the task. A tracked change keeps the date of its message and the
stage names the chatter tracked; its user is the user of the author of the
message, the one with the lowest id when the author has several, none when
the author has no user.

Nothing is guessed. A tracked change that does not start where the one
before ended stays as tracked. The row for the current stage is left out
when the last stage update is missing or earlier than the last tracked
change, and so is any row that would have no date. The fill writes one line
to the server log with the number of rows of each case and of the rows left
out.

Install the module with the server stopped. A worker that has not loaded the
module yet changes stages without writing a row, and the fill skips a task
that has rows, so such a change stays out of the log.
