# A task records its actual hours and the coefficient its estimate applied, and a project marks the stages that need actual hours

Status: accepted (2026-12-07, ported from the 16.0 record of the same number, accepted 2026-11-26)

The 16.0 branch made this change first, in 16.0.2.31.0 and 16.0.2.32.0. Its record, under the same number there, holds the decision and the alternatives it rejected; this one states the decision as it stands on 20.0 and where the port departs from 16.0.

An estimate made with an agent is priced from a table of measured anchors (a shape of work and the focused hours it took). How far the anchors sat from the real work was measured outside Odoo: only a fraction of the tasks was ever measured, the measurement could not be filtered by the task's tags or type, and the actual time of a task was nowhere on the task.

From 20.0.2.29.0 the task carries both sides, and Odoo turns them into the correction:

- `actual_hours` (Actual Hours): the focused hours the task took to done, waits on other people left out. It sits next to the Estimate on the form, in projects flagged AI-driven. It is never negative and never NaN or infinite, in any stage. A copy starts without it, except a copy that keeps the source's stage (a plain Duplicate, a project duplication), which takes it as it takes the Resolution (ADR 0002). The next occurrence of a recurring task, a task created from a template and a project template made from a project start without it.
- `estimate_coefficient` (Estimate Coefficient): the factor the estimate multiplied the anchor price by. Empty means the estimate was not priced from the anchors (a number someone gave, the Estimate edited by hand): Odoo has no empty number apart from 0, so 0 is empty. A create without it leaves it empty, and a write that changes the Estimate (`allocated_hours`) without it clears it; writing 0 clears it too; a negative value, NaN and infinity are refused. It is not on the form: the tooling that estimates writes it with the Estimate. The next occurrence of a recurring task and a copy take it as it is.
- `actual_hours_required_states` (Stages Requiring Actual Hours) on the project: a task enters these stages only with `actual_hours` above zero. The rule runs where the rules of ADR 0002 and ADR 0004 run, in projects flagged AI-driven, templates left out, whoever makes the change. A task already in the stage keeps every other edit, and its Actual Hours may be cleared there.
- `get_estimate_coefficient(tag_ids, task_type, user_ids)` on `project.task`: over the closed tasks of those assignees with both hours and an Estimate Coefficient, archived tasks, templates and tasks with Resolution No change left out, the first of four levels with at least five tasks (every given tag and the type, at least one given tag and the type, the type, all; a level that needs tags or a type is skipped when none is given), its thirty most recently closed, the median of `actual_hours * estimate_coefficient / allocated_hours`. Fewer than five in all give 1.0 and no level. It returns the coefficient, the number of tasks, the level and their keys, and reads with the caller's rights.

**The applied coefficient is stored.** A coefficient measured as actual over the corrected estimate drifts back to 1 once the corrected estimates start to hit. Multiplying by the coefficient each estimate applied measures the actual against the price before the correction, so a correction that works keeps itself. An estimate not priced from the anchors measures no anchor, so its empty coefficient keeps it out of the median; so does Resolution No change, a close that measures no estimate.

**Names of 16.0.** The fields, the table `project_actual_hours_required` and its columns, the method, its levels and its result carry the names of the 16.0 branch, so a database upgraded from it keeps its coefficients, Actual Hours and marked stages, and a tool written for one branch calls the other.

**What differs from 16.0.**

- *Closed is a state.* A task is closed when its `state` is Done or Cancelled, as Odoo 20 closes it (ADR 0015 for the dashboard), not because its stage is folded. The newest are those of the latest `date_last_stage_update`, which Odoo 20 also sets on a change of state, so a task set Done today in a stage it entered long ago is among the newest. The rule itself reads stages only, as the other two rules do: a task set Done outside the marked stages needs no Actual Hours.
- *Templates.* Odoo 20 has task and project templates; they are outside the rule, as they are outside the other two, and they count in no coefficient: a task converted into a template keeps its state and its hours but is no work done.
- *No recurrence-wide write.* Odoo 20 has no `recurrence_update`, so a new Estimate empties the coefficient of the tasks written, where on 16.0 it reaches every task of the recurrence such a save changes.
- *The portal.* On Odoo 20 a collaborator of a shared AI-driven project may give an Estimate (ADR 0004). Their new Estimate empties the coefficient too, which the portal may neither read nor write: the clearing runs as superuser. On 16.0 the portal gives no Estimate.
- *Hours in a title.* With Task Logs (`hr_timesheet`) installed, Odoo 20 reads hours from a title such as `Fix 2h` into the Estimate, after the stored fields of the same save; the module gives back an Estimate the save sent (ADR 0004). That reading of the title writes the Estimate without a coefficient, so it empties the coefficient; the Estimate given back takes back the coefficient the save sent, else the one the task had before the save. A title's hours kept take the coefficient the save sent with them; without one they empty it, as any new Estimate without a coefficient.

**Existing tasks.** No task is written: the two columns are added empty, Actual Hours stay empty until someone writes them, and no stage is marked until a project lists one. Unlike 16.0.2.31.0, no update fills the coefficient with 1.0: on this branch no database is known that priced its estimates from the anchors before.

**Consequences.**

- Where a project lists its closing stage, every task moved there needs Actual Hours, also for people who log timesheets: closing a task takes one more number.
- A task created straight into a marked stage needs the hours in the same create: a mail alias, a kanban quick create in that column, a task created from a sales order line, a copy that keeps the stage of a source without them is refused there.
- A stage listed for a Resolution, for a type and an estimate and for Actual Hours refuses for the Resolution first, then for the type and the estimate, then for the Actual Hours.
- The coefficient is per assignee: a task assigned to several people counts in the coefficient of each of them, and once in a call that names several.
- Done and Cancelled tasks count, a cancelled task with Actual Hours included, unless it was closed with Resolution No change.
- A project duplication copies its closed tasks with their Actual Hours, and core gives each copy the time of the copy as its last stage update: the copies become the most recently closed tasks of their assignees and count beside their sources until thirty newer tasks close.

Reversal cost: drop the two fields, the project setting and the method. The Actual Hours written are lost with the column unless exported first.
