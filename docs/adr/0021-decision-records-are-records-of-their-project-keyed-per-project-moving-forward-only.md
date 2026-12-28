# Decision records are records of their project, keyed per project, moving forward only

Status: accepted (2026-12-10, ported from the 16.0 record of the same number, accepted 2026-12-10), amended (2026-12-28: the member roles are in the module itself, its bridge module is gone)

The 16.0 branch made this change first, in `project_decision_record` 16.0.1.0.0 and its bridge to `project_member_access`. Its record, under the same number there, holds the decision as 16.0 took it; this one states it as it stands on 20.0 and where the port departs from 16.0. The port, 20.0.1.1.0 of both modules, carries the amendments 16.0 made to its record the same day: the form shows only what the user may change, Amended By is read-only, and the bridge declares its model through the hooks of `project_member_access`.

Architecture decision records lived as Markdown files in a repository's `docs/adr`: numbered by hand, so two branches could take the same number; written, changed and accepted only through commits and pull requests; and named by a file number that says nothing about the project they belong to. A project that plans its work in Odoo wants its decisions next to its tasks, with keys like its tasks', and a copy that a reader outside Odoo can take without a checkout.

From `project_decision_record` 20.0.1.1.0 a decision record is a record of `project.decision.record` (UI "Decision Records"), a `mail.thread` of its project: key, title, project, state, body, author (its creator), chatter, the tasks and installed modules it concerns, the record that supersedes it, the records it amends, the date it was accepted. The body is HTML, edited in the form; `body_markdown` is a stored Markdown copy made by `project_ai_driven`'s converter, for readers outside Odoo and for the change notes below. Those readers rely on the field names `key`, `name`, `project_id`, `state`, `body`, `body_markdown`, `date_accepted`, `task_ids`, `module_ids`, `module_names`, `superseded_by_id`, `supersede_ids`, `amends_ids`, `amended_by_ids` and `write_date`, and on the state values `draft`, `accepted`, `superseded`, `retired`: they are a contract, the same on both branches, changed only together with them.

**Keys.** A record's key is `<project key>-ADR-<number>`, PROJ-ADR-12. The server issues the number from a sequence of the project (`decision_record_sequence_id`), created with its first record. The sequence only moves forward: a deleted Draft leaves a gap and the server never issues its number again; so does a create refused after the number was drawn. A record created with a number of its own, as an import of existing files does, keeps it, and the sequence moves past it when the number is at or above it, so new records continue after the highest imported one. Naming a number takes someone who manages the project's records (below); the field can be mapped in Odoo's Import dialog. The key is computed from the project's key and the number and stored, unique, so a renamed project key renames its records' keys. A project without a key gets no record. A record never changes its project or its number: in another project it would be another decision with another key, so a new record is made there instead.

Rejected: the task key sequence for the numbers. Decision and task numbers would interleave, and a key would say nothing about how many decisions came before it.

Rejected: numbering by the highest existing number plus one. Deleting the last Draft would hand its number to the next record, and a key quoted in a message or a commit would then lead to another decision.

**States move forward only.** Draft to Accepted, which sets the date accepted to that day unless the same write names a date (an import does); Accepted to Superseded or Retired. Superseded and Retired are final: a mistake is corrected by a new record, never by moving one back. A superseded record names its replacement: a record of the same project, not itself, Accepted or itself superseded (chains are allowed, loops are not). A retired record names none, and only a superseded one names one. "Amends" is a link between records, not a state: the amending record lists the records it amends, which stay as they are. The link belongs to the amending record: "Amended By" is only read, never written, since writing it would change the amends of other records without their own checks. The field is read-only in its declaration, so Odoo's Import dialog does not offer it as a column, and a create or a write that names it, through a default too, is refused.

| State | Title, body, links |
|---|---|
| Draft | editable |
| Accepted | editable by those who manage the project's records; each change of the body posts a note naming who and when, with a unified diff of the Markdown before and after |
| Superseded | read-only |
| Retired | read-only |

The body is not tracked as the other fields are: the module writes the note of each change itself, a diff of the Markdown, not of HTML tags, so the reader sees the sentences that changed. Posting in the chatter and following stay open in every state, to everyone who reads the record. Only a Draft is deleted; an Accepted, Superseded or Retired record stays, as the history later decisions refer to. Whoever manages the project's records may also create one directly in any state, as an import does.

Rejected: free state changes, back to Draft included. A decision that people quote by key would change meaning under them; a new record that supersedes it keeps both versions readable.

**Access follows the project.** A record is found, read, written, created and deleted only by whoever can read its project, archived or not, as a checklist item follows its task (ADR 0007). The model has two access rights for Project / User: `access_project_decision_record_read`, read, and `access_project_decision_record_write`, create, write and delete, both with the domain `[('project_id', 'access', 'read')]`. Odoo 20's `access` operator applies the access of `project.project` for reading to the project of each record, so a row any module adds to projects, the company restriction included, applies here unchanged. Project / User creates Drafts and edits them; accepting, superseding, retiring, editing an Accepted record, and creating in another state or with a number take one check per project, `project.project._may_manage_decision_records`: Project / Administrator or a Settings administrator. Portal users have no access right. Links made from a task's Decision Records tab are the task's: whoever may edit the task links or unlinks a record in any state, since the write goes to the task and never to the record; on the record's own form its tasks follow the rules above.

Who may create is one hook, `project.project._may_create_decision_records`, here every user who reads the project. A create is refused on it before a number is drawn, in the words of `_get_decision_record_create_refusal`, and the superuser is never refused. A per-user flag, `is_editable`, makes the form's fields read-only for whoever may not change the record now: a Superseded or Retired record, an Accepted one for whoever does not manage the project's records, a Draft its write access rows refuse, a new record where the create right or the project's create hook refuses. The server still checks every change.

Rejected: following the project's tasks instead of the project. A record names tasks, not one task, and a project's first decision may come before its first task.

**With project_member_access** the bridge `project_decision_record_member_access` installs itself and applies the roles of ADR 0013 inside Public and Private projects:

| In a Public or Private project | Reader | Contributor | Editor | Admin | Project / Administrator |
|---|---|---|---|---|---|
| Read records, post in the chatter | yes | yes | yes | yes | yes |
| Create a Draft | no | yes | yes | yes | yes |
| Edit or delete a Draft one created | no | yes | yes | yes | yes |
| Edit or delete another's Draft | no | no | yes | yes | yes |
| Accept, supersede, retire, edit an Accepted record, create in another state or with a number | no | no | yes | yes | yes |

A record has no assignees or UAT users, so "own" is its creator, and only while they hold the Contributor role or higher: a Reader edits no Draft, not one they created before their role was lowered. Unlike a task, a Project / Administrator without a role acts on every record of these projects. A record's notifications there reach only users who can read it, as a task's do. Standard projects stay as without the bridge.

The bridge adds two `ir.access` restrictions, rows without a group, one for create and one for write and delete, each `outside OR allow` from `res.users._project_member_access_domain`, and no permission: a record's permissions read its project, which `project_member_access` opens to whoever the mode and the members let in. It declares its model through the hooks of `project_member_access` (ADR 0013): `_get_project_member_access_paths` adds the model, with `project_id` as its path to the project; `_get_project_member_access_own` makes a record one's own as above; `_get_project_member_access_allow` lets Project Administrators act on every record and Contributors create, while changing and deleting keep the default, an own record or the Editor role. On `project.project` it widens `_may_manage_decision_records` with the project's Editors and Admins, has `_may_create_decision_records` evaluate the create restriction on a new record of the project, so the form and a refused create follow the restriction itself, and words the refusal, which names the roles that may create.

Rejected: the roles in the module itself. A database without `project_member_access` would have to install it for this module's sake.

2026-12-28: the roles are in the module itself and the bridge is gone, as the members of a project are part of `project_ai_driven` now (ADR 0013), which this module depends on. The rules above stand. A pre-migration takes over the two restrictions of the bridge.

**What differs from 16.0.**

- 16.0 gives Project / User every operation on records and filters each by read access on the project, overriding `_apply_ir_rules` and `_filter_access_rules_python`. Here the two access rights say it, with Odoo 20's `access` operator.
- 16.0's bridge says its restrictions in two global record rules. Here they are `ir.access` restrictions under the external ids of those rules, `project_decision_record_rule_member_access_create` and `project_decision_record_rule_member_access_write`. A model's entry in `_get_project_member_access_paths` is its path to the project alone, where 16.0 gives a project path and a task path.
- A record is named by its `display_name`, `<key> - <title>`, computed, where 16.0 overrides `name_get`.
- Only a Draft is deleted, whatever the context of the call: Odoo 20 lifts the guard only while it uninstalls the module. 16.0 runs the guard at uninstall too and lifts it for the superuser with the uninstall flag.

**Consequences.**

- A user who reads a project reads its decision records: in a project visible to its Team Members only, its Team Members and Project Administrators. A user who reads a task of the project only as a follower or an assignee reads none of them.
- A record names modules among the installed ones, picked as a task's modules are; a module uninstalled later stays on it.
- A project that holds decision records cannot be deleted (restrict): its Drafts can be deleted first, its other records never, so a project with a decision once accepted stays.
- A key quoted somewhere may lead to no record (a deleted Draft) but never to another one, unless a manager imports a record under that number on purpose.

Reversal cost: uninstall the modules; the records and their links go with them, and the projects' number sequences stay behind as unused sequences.
