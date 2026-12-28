**Find and write records**

* *Project > Development > Decision Records*, under the heading
  **Decisions**, lists the records of every project the user reads. Filter
  them by state, group them by project or status, search by key, title,
  module or project. A phone shows them as cards.
* The **Decision Records** button of a project form opens the project's
  records; a record created there belongs to that project.
* A new record needs a project with a key and a title. The body, the
  records it amends, its tasks and its installed modules are optional. It
  starts as a Draft with the project's next number.

**Move a record along**

The form header shows these buttons to those who manage the project's
records:

* **Accept**: from Draft to Accepted, dated today.
* **Supersede**: asks for the replacement, an Accepted or Superseded record
  of the same project, and moves the record to Superseded.
* **Retire**: from Accepted to Retired, after a confirmation.

What each state allows:

========== ============================================================
State      Title, body, Amends, tasks, modules
========== ============================================================
Draft      changed and deleted by everyone who may create records
Accepted   changed by those who manage the records, Date Accepted too;
           each change of the body posts a diff note
Superseded read-only
Retired    read-only
========== ============================================================

The form shows the title, body, Amends, tasks and modules read-only to a
user who may not change them now: a Superseded or Retired record to
everyone, an Accepted one to those who do not manage the records, a Draft
to those the access rows do not let write it, and a new record to those
who may not create one in its project.

Posting in the chatter and following stay open in every state to everyone
who reads the record.

**From a task**

The **Decision Records** tab of a task lists the records linked to it.
Whoever may edit the task links or unlinks a record there, in any state:
the link is a change of the task, not of the record. On the record's form,
its tasks follow the rules of its state.

**Who may do what**

* Project / User, in a Standard project the user reads: read records, post and
  follow, create Drafts, change and delete any Draft.
* Project / Administrator and Settings administrators, besides: accept,
  supersede and retire records, change Accepted ones, and create a record in
  another state or with a number of its own.
* Portal users: nothing.

A manager imports existing decisions with their numbers through Odoo's
Import dialog: each keeps its number, and new records continue after the
highest one. The dialog does not offer Amended By, which is read-only: the
Amends of the amending record carries the link.

**Roles in a Public or Private project**

==================================== ====== =========== ====== ===== =============
Action                               Reader Contributor Editor Admin Project
                                                                     Administrator
==================================== ====== =========== ====== ===== =============
Read records, post in the chatter    yes    yes         yes    yes   yes
Create a Draft                       no     yes         yes    yes   yes
Change or delete an own Draft        no     yes         yes    yes   yes
Change or delete another's Draft     no     no          yes    yes   yes
Accept, Supersede, Retire            no     no          yes    yes   yes
Change an Accepted record            no     no          yes    yes   yes
Create in any state or with a number no     no          yes    yes   yes
==================================== ====== =========== ====== ===== =============

Without a role, an internal user is a Reader of a Public project. A Project
Administrator or a Settings administrator acts on every record of these
projects, with a role or without one; for tasks, a Project Administrator
without a role is a Reader.

A role opens nothing a user's groups do not: decision records take Project
/ User rights.
