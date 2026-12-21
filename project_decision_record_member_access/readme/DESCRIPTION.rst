Installs itself beside ``project_decision_record`` and
``project_member_access``. Inside a Public or Private project, the members'
roles decide who creates, changes, accepts, supersedes and retires the
project's decision records. Standard projects keep the rules of
``project_decision_record``, and members change nothing there.

Reading follows the project, as without this module: in a Public project
every internal user reads its records, in a Private project its members do,
and Project Administrators read them everywhere. The rights of each role are
in *Usage*.

* A user's own Draft is one they created, and only while they hold the
  Contributor role or higher: a Reader changes no Draft, not even one they
  created before their role was lowered.
* A create refused for a missing role says why, and draws no number from
  the project's sequence.
* The form shows a record's title, body and links read-only to a user whose
  role does not let them change it, and a new record's to one whose role
  does not let them create it in the project.
* The notifications of a record, by email or in the Discuss inbox, reach
  only the followers and recipients who can read it, as a task's do.

**How it works**

Two ``ir.access`` restrictions, rows without a group, one for create and
one for write and delete, each ``outside OR allow``: *outside* is a record
of a Standard project, *allow* the role condition for the current user, from
``res.users._project_member_access_domain``. Restrictions are AND-ed with
the permissions, so they take access away inside Public and Private projects
only. The module adds no read row and no permission: permissions are OR-ed,
and those of ``project_decision_record`` already open the records of every
project the user reads, which ``project_member_access`` opens to whoever its
mode and members let in.

The module puts its model under the roles through the hooks of
``project_member_access`` on ``res.users``:

* ``_get_project_member_access_paths`` adds the model, with ``project_id``
  as its path to the project and no task;
* ``_get_project_member_access_own`` makes a record the user's own when
  they created it and hold the Contributor role or higher;
* ``_get_project_member_access_allow`` lets Project Administrators act on
  every record and Contributors create; changing and deleting keep the
  default: an own record, or the Editor role or higher.

On ``project.project``, ``_may_manage_decision_records`` adds the Editors
and Admins of a Public or Private project to those who manage its records,
and ``_may_create_decision_records`` evaluates the create rule on a new
record of the project, so the form and the refused create follow the rule
itself. ``_get_decision_record_create_refusal`` names the roles that may
create.

The design record is
``docs/adr/0021-decision-records-are-records-of-their-project-keyed-per-project-moving-forward-only.md``
in this repository; the roles are those of ``project_member_access``.
