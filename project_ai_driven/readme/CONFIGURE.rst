* On a project, switch on **AI-driven Project** (*Settings* tab, *Tasks
  Management*) to show the Technical Solution, Pull Requests and Sessions
  tabs, the Resolution and Actual Hours on its tasks, and to hide the core
  priority star on them.
* Below it, a system administrator (``base.group_system``) switches on
  **Develops This Odoo** on the one AI-driven project whose tasks change
  this Odoo database: its tasks show their Modules. The setting is shown to
  system administrators only, on a project that is AI-driven or carries the
  flag. One project carries it at most, archived projects included: to move
  it, switch it off on the project that has it, then on on the other one.
  Only a system administrator archives or deletes the project that carries
  it.
* Then, on an AI-driven project, **Stages Requiring a Resolution** lists
  the stages a task enters only with a Resolution, and with a pull request
  when the Resolution is Code. Only stages of the project can be picked.
  Leave it empty to switch the closing rule off.
* Below that, **Stages Requiring a Type and an Estimate** lists the stages a
  task enters only with a task type and an estimate above zero hours. Only
  stages of the project can be picked. Leave it empty to switch the estimate
  rule off.
* Below that, **Stages Requiring Actual Hours** lists the stages a task
  enters only with Actual Hours above zero; timesheet hours do not count.
  Only stages of the project can be picked. Leave it empty to switch the
  actual hours rule off.
* What creates a task straight into a stage of that second list without
  both values is refused there: an email to the alias of the project, which
  gives neither value; a sales order line that creates a task, which gives
  no task type. The kanban quick create asks for both in such a column, and
  refuses an Estimate left at zero; a column whose stage also requires a
  Resolution refuses it, as it asks for none.
  A copy that keeps the stage of its source, a plain Duplicate or the
  duplication of a project, takes the type and the estimate of its source,
  so it is refused only where its source sits in such a stage without them.
* The same holds for the third list: an email to the alias, a sales order
  line and the kanban quick create give no Actual Hours, so they are refused
  in its stages. A copy that keeps the stage of its source takes its Actual
  Hours, so it is refused only where its source sits in such a stage
  without them.
* Checklist items, question rows, session rows, test cases, holdout
  scenarios and holdout results are managed by users with the **User**
  access of *Project* (Settings > Users, the *Access Rights* tab of a user).
  Such a user reads the lines of the tasks they can read and creates,
  changes and deletes those of the tasks they can change: core lets a
  project user read every task template without project, and so its lines,
  but change them only where the template may be changed. The Checklist,
  Test Cases, Holdout Scenarios, Technical Solution and Sessions tabs, and
  the checklist and test case figures of the task's kanban card, are hidden
  from users without that access.
* Judge runs are read, created, changed and deleted by every user with the
  **User** access of *Project*, whatever tasks they name.
* Over a connector, which agents reach holdout scenarios and results is set
  in the agent tooling, not in this module: in Odoo, every project user who
  can read a task reads its scenarios.
* The system parameter ``project_ai_driven.holdout_scenarios_block`` is read
  by the agent tooling, not by this module. Set to ``True``, failed holdout
  scenarios block a pipeline's QC gate; unset, they are advice.
  ``blocking_bar_met`` of the acceptance metric tells when the labelled
  failures reach the bar for it.
* **Project > Development > Task Notes** and the **Notes** button of the
  task form are shown to users with the **User** access of *Project*. They
  list the notes of the tasks the user can read; the menu leaves out those
  of templates.
* Pull requests are read by every internal user and created and edited by
  users with the **User** access of *Project*. No access right allows
  deleting one.
* The Modules of a task, on the form and in the task search, are shown to
  users with the **User** access of *Project* only.
* The stage log is read by system administrators (``base.group_system``)
  only. No access right allows creating, changing or deleting a row.
* To be notified of checklist items of which you are neither the assignee
  nor the reviewer, edit your follower subscription on the task or on the
  project and tick *All checklist updates*.
* An integration that writes tasks or checklist items passes
  ``mail_auto_subscribe_no_notify`` in the context to keep the write silent:
  no assignment notification, no checklist post. Without the key the
  notifications are queued as for any user, also for an account that has no
  email address to send them from.
* The images that task texts give to attachments follow core's system
  parameters for every attachment upload: an image larger than
  ``base.image_autoresize_max_px`` (``1920x1920`` by default, ``0`` to keep
  every size), of a type listed in ``base.image_autoresize_extensions``
  (``png,jpeg,bmp,tiff``), is resized at the quality of
  ``base.image_autoresize_quality`` (``80``).

A new project, and every project of a database that installs the module,
has the Access Standard: nothing changes until a project is switched.

**Make a project Public or Private**

As a Project Administrator, on the project form:

#. *Settings* tab: set **Access** to Public or Private. The Visibility, the
   Team Members and the share button are hidden, and the *Members* tab
   appears. The *Share* entry of the gear menu stays and is refused.
#. *Members* tab: add the users with their role, at least one Admin, and
   save. A Project Administrator names the first Admins of the project; from
   then on only its Admins and Settings administrators change its members,
   its Access and its other settings.
#. For a Private project, add every assignee and UAT user of its tasks as a
   member first: only members are set on its tasks afterwards, and only
   members read it.
#. Give the project stages of its own: a stage it shares with a Standard
   project is changed only by a Project Administrator who is an Admin of
   one of the Public or Private projects the stage belongs to.

The project form and the stages are saved with Project / Administrator
rights: an Admin who keeps the members or the stages needs them too. The
project that develops this Odoo cannot be Private.

**Back to Standard**

An Admin sets **Access** to Standard: the Visibility decides again, and the
members stay on the project, hidden, acting on nothing.
