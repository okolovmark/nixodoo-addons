A project keeps its decisions next to its tasks as **Decision Records**
(``project.decision.record``): a key such as ``PROJ-ADR-12``, a title, an
HTML body, a state that moves forward only, links to the tasks, installed
modules and other records a decision concerns, and a chatter. Whoever reads
the project reads its records; a Project Administrator accepts, supersedes
and retires them.

**Fields other systems read**

Readers outside Odoo rely on these field names and on the state values
``draft``, ``accepted``, ``superseded`` and ``retired``.

====================== ======================================================
Field                  Content
====================== ======================================================
``key``                ``<project key>-ADR-<number>``, stored and unique
``name``               The title
``project_id``         The project; a record never changes it
``state``              ``draft``, ``accepted``, ``superseded`` or ``retired``
``body``               The text, in HTML
``body_markdown``      A stored Markdown copy of ``body``
``date_accepted``      The day the record was accepted
``task_ids``           The tasks the decision concerns
``module_ids``         The installed modules the decision concerns
``module_names``       Their technical names, sorted, separated by commas
``superseded_by_id``   The record that replaces this one
``supersede_ids``      The records this one replaces
``amends_ids``         The records this one amends
``amended_by_ids``     The records that amend this one, read-only
``write_date``         The last change of the record; a link made from a
                       task's tab does not move it
====================== ======================================================

**Keys**

* The number comes from a sequence of the project
  (``decision_record_sequence_id``), created with its first record. The
  sequence only moves forward: a deleted Draft leaves a gap, and its number
  is never issued again.
* A record created with a number of its own, as an import does, keeps it;
  the sequence moves past it when the number is at or above the next one.
* A new project key renames the keys of the project's records. A project
  without a key holds no records.
* A record never changes its project or its number.
* The display name is ``<key> - <title>``; a search by name finds records by
  key or title.

**States**

A record moves from Draft to Accepted, then from Accepted to Superseded or
Retired, never back. ``readme/decision_record_states.puml`` draws the
states.

* Accepting a Draft sets Date Accepted to that day, unless the same write
  names a date.
* A Superseded record names the record that replaces it: another record of
  the same project, Accepted or itself Superseded. Chains are allowed, loops
  are refused. Only a Superseded record names one.
* Superseded and Retired are final: the record no longer changes. A new
  record corrects it.
* Amends is a link, not a state. The amending record lists the records it
  amends; they keep their state and show it under Amended By. Amended By is
  read-only: the Import dialog does not offer it, a create or a write of it
  is refused, and the link changes only through the Amends of the amending
  record.
* Each change of an Accepted record's body posts an internal note with the
  author, the time and a unified diff of the Markdown before and after.
* Only a Draft can be deleted. A project cannot be deleted while it holds
  decision records.

**Access**

A user finds, reads, changes, creates and deletes a project's records only
when they can read the project, archived or not: every access row on
projects, the company row included, applies to its records. Inside a Public
or Private project (``project_ai_driven``) the roles of its members decide
who creates, changes, accepts, supersedes and retires them; reading follows
the project. The rights of each group and role are in *Usage*.

* A user's own Draft is one they created, and only while they hold the
  Contributor role or higher: a Reader changes no Draft, not even one they
  created before their role was lowered.
* A create refused for a missing role says why, and draws no number from
  the project's sequence. The superuser is never refused.
* The notifications of a record of such a project, by email or in the
  Discuss inbox, reach only the followers and recipients who can read it, as
  a task's do.

Two ``ir.access`` restrictions, rows without a group, one for create and one
for write and delete, say it: ``outside OR allow``, from
``res.users._project_member_access_domain``. The module puts its model under
the roles through the hooks ``project_ai_driven`` describes
(*How the Access works*): ``_get_project_member_access_paths``,
``_get_project_member_access_own`` and ``_get_project_member_access_allow``.
``project.project._may_create_decision_records`` evaluates the create row on
a new record of the project, for the form and the create alike.

**Editable by Me** (``is_editable``), computed for the current user, makes
the form's title, body and links read-only to a user who may not change
them now.

The design record is
``docs/adr/0021-decision-records-are-records-of-their-project-keyed-per-project-moving-forward-only.md``
in this repository.
