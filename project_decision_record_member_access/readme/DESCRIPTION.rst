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
* The notifications of a record, by email or in the Discuss inbox, reach
  only the followers and recipients who can read it, as a task's do.

**How it works**

Two global record rules, one for create and one for write and unlink, each
``outside OR allow``: *outside* is a record of a Standard project, *allow*
the role condition for the current user, from
``res.users._project_member_access_domain``. There is no read rule and no
rule for internal users that grants access: no group rule restricts
decision records. ``project.project._may_manage_decision_records`` adds the
Editors and Admins of a Public or Private project to those who manage its
records.

The design record is
``docs/adr/0021-decision-records-are-records-of-their-project-keyed-per-project-moving-forward-only.md``
in this repository; the roles are those of ``project_member_access``.
