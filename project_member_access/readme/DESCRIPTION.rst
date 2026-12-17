A project gets an **Access** mode and members with a role: Reader,
Contributor, Editor or Admin. In a Public or Private project the roles, not
the project's Visibility or its followers, decide who reads the project and
its tasks and who changes them.

**Access modes** (``project.project``, ``access_mode``)

* **Standard**, the default: the project's Visibility decides, as without
  this module; its members change nothing.
* **Public**: every internal user reads the project and its tasks, as a
  Reader where they hold no role.
* **Private**: only its members read them.

Project Administrators read every project, Private included, and act as
Readers where they hold no role. Settings administrators are Admin of every
project. Portal users and followers get nothing from a Public or Private
project. A role opens nothing a user's Odoo groups do not: creating or
deleting a task takes Project / User rights, saving the project form
Project / Administrator rights. The rights of each role are in *Usage*.

**What follows the project**

Inside a Public or Private project:

* Checklist items, question rows, test cases, sessions, holdout scenarios
  and holdout results are read with their task, and written, created and
  deleted by whoever may edit it; the task of a library scenario is the bug
  task whose run wrote it.
* Tasks Analysis, the burndown chart, milestones and project updates are
  read by whoever reads the project; milestones and updates are changed, and
  moved into the project, by its Admins.
* A pull request is read by whoever reads one of its tasks, and changed,
  linked or deleted only by whoever edits each of its tasks in such
  projects. Linking a known link to one's own task stays open.
* The stages of the project are changed only by its Admins, a stage shared
  with other projects included.

**Checks on writes**

Besides the record rules, a create or a write is refused when:

* anyone but an Admin changes or clears the assignees of a task, or creates
  a task with assignees;
* anyone but an assignee of the task, an Editor or an Admin moves it to
  another stage;
* anyone but an assignee of the task, an Editor or an Admin sets its UAT
  users: changes or clears them, creates the task with them or moves it in
  with them;
* a task enters the project, by its own move or, as a sub-task that
  follows its parent, by its parent's or by a new parent, and the user is
  not a Contributor, Editor or Admin of it, or not an Admin when the task
  has assignees;
* a task leaves the project and carries along sub-tasks the user may not
  edit there;
* in a Private project, a user who is not a member is set as assignee or
  UAT user; tasks that carry one when the project turns Private, or when the
  user leaves its members, keep them;
* the last Admin of the project is removed or given a lower role, or the
  project is made Public or Private without an Admin;
* the project that develops this Odoo is made Private.

In every project, Standard included, the assignees and the UAT users of a
task take existing users only: a command there that creates a user or
changes one is refused to everyone but Settings administrators, as Odoo 19
would apply it past what the writer may change of users.

A sub-task that shows only under its parent (``display_in_project`` off,
as a sub-task created in its parent's project is) follows its parent's
project: Odoo moves it into the project its parent moves to, and into the
project of a new parent it is given, in the same change. Such a move is
checked as the user's own, and one refusal refuses the whole change.

The next task of a recurrence in a Private project, which Odoo creates as a
copy of the latest task of the recurrence when that task is closed (Done or
Cancelled), takes only the assignees of the task it repeats who are still
members of the project, and so do its sub-tasks; the others are left out
rather than refused, so they never refuse the closing.

A member row keeps its project and its user. The Admins of a Public or
Private project and Settings administrators add, change and remove its
members. A Project Administrator keeps the members of a Standard project,
which the form does not show, and names the first Admins, themselves or
other users, in the save that makes a project Public or Private, a new
project included. Once such a project has an Admin, a Project
Administrator who is not one of its Admins adds no member to it. A refusal
names no record the user cannot read, and a refused create names its task
by its name alone, without the key it drew.

**Notifications**

Notifications of such a project, of its tasks and of its updates, by email
or in the Discuss inbox, reach only the followers and recipients who can
read them; the followers list itself does not change.

**Portal links**

Portal links do not open such a project or its tasks: their access tokens
are cleared when the project becomes Public or Private, or a task moves into
it; while it stays so, the project and its tasks keep no token and its share
buttons are hidden. Attachments keep theirs: such a token opens that one
file only, as the images pasted into a description or a message need.

**How it works**

For each model and operation the module adds a global record rule
``outside OR allow``: *outside* is a record of a Standard project or of no
project, *allow* the role condition for the current user. A global rule is
AND-ed with every other rule, so it takes access away inside Public and
Private projects only. Where a group rule of another module could still
deny inside (a followers-only Visibility, a missing follower), a rule for
internal users grants the same ``inside AND allow``. The domains come from
``res.users._project_member_access_domain`` and read four stored user sets
of the project, computed from its members and never written directly:
``member_user_ids``, ``contributor_user_ids``, ``editor_user_ids`` and
``admin_user_ids``, each holding a role and those above it. What a rule
cannot say about a write is checked in ``create`` and ``write``. The
superuser and ``sudo()`` pass every check.

Another module puts a model of its own under the roles by overriding hooks
of ``res.users`` and adding rules that call
``_project_member_access_domain`` for that model:

* ``_get_project_member_access_paths``: each model with its path to the
  project and to the task, ``""`` for the record itself and ``None`` for no
  task;
* ``_get_project_member_access_own``: the user's own records, by default
  those of a task the user created, is assigned to or tests; a model
  without assignees overrides it;
* ``_get_project_member_access_allow``: the records the user's role allows
  an operation on, for an internal user who is no settings administrator.

Settings administrators, portal users, *outside* and the grant rule stay
as above. ``_get_project_member_access_readable``,
``_get_project_member_access_held`` and
``_get_project_member_access_outside`` give the parts of the default
domains. ``project_decision_record_member_access`` uses these hooks for
decision records.

``readme/access_model.puml`` draws the model and the rules; the design
record is ``docs/adr/0013-a-project-s-access-is-a-mode-and-member-roles.md``
in this repository.
