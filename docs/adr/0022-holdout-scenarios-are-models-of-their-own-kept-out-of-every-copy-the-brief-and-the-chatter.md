# Holdout scenarios are models of their own, kept out of every copy, the brief and the chatter

Status: accepted (2026-12-15, ported from the 16.0 record of the same number, accepted 2026-12-14)

The 16.0 branch made this change first, in 16.0.2.34.0. Its record, under the same number there, holds the decision as 16.0 took it; this one states it as it stands on 20.0 and where the port departs from 16.0.

A pipeline's acceptance judge checks a task apart from the session that develops it. Besides the visible test cases it runs holdout scenarios: acceptance checks of the task that the developing session never sees, and the scenarios that the run of a bug task adds to the library of each module it touched. A session that reads the checks it is judged by builds to them rather than to the task. The scenarios still need a store where the judge records each run, the maintainer labels the failures and a metric counts them over time. The agents of a session share one system user and one Odoo login; the concern is a session that reads what its work touches, not one that hunts.

**The store.** From `project_ai_driven` 20.0.2.31.0 the store is three models of the production database:

- `project.holdout.scenario`: a name, steps, expected results and a kind, task or library. A library scenario names an installed module, which then cannot be deleted from the module list; its task is the bug task whose run wrote it.
- `project.holdout.result`: one per scenario and task it ran on. A state (Not run, Passed, Failed, Waiting, Disputed), the evidence of each step, Verified by and Verified on stamped on Passed, Failed and Disputed and cleared on Not run, the visible test case a failure was copied to (From holdout), and the maintainer's label, Real bug or Invented requirement. The label judges the requirement, not the run, so it stays across runs.
- `project.judge.run`: one row per judge run, written by the developing session, with its counts, tokens, duration and whether it is the first run of its QC round. `get_acceptance_metric(date_from, date_to)` aggregates the runs, the judged test cases and the results of a window, in UTC.

**Out of the brief and the chatter.** Scenarios and results have no chatter, a write of them through the task posts nothing on it, and the task brief does not read them. A failure reaches the developer as a visible test case, From holdout, on the task of its result.

**Out of every copy.** `data/neutralize.sql` deletes every scenario and result, with their attachments, whenever Odoo neutralizes a database, so a development or test copy of production holds none. It also runs on a database that has no holdout tables yet. The test cases From holdout stay: they are visible by design.

**Access.** A scenario and a result follow the access of their task as the lines of a task do (ADR 0007), for Project / User: in Odoo, people read them as they read the task and change them as they change it. Every Project / User reads and writes the judge runs. Which agents reach the holdout models over a connector is the agent tooling's call: a gate there lets only the acceptance judge and the scenario writer call them, since Odoo sees the same login for every agent of a session and cannot tell them apart.

**Blocking is the tooling's.** The module stores and counts; it does not gate. The system parameter `project_ai_driven.holdout_scenarios_block`, read by the agent tooling, makes failed scenarios block the QC gate; unset, they are advice. `blocking_bar_met` of the metric reports when at least 10 failures are labelled and two thirds of them are real bugs.

Rejected: a flag on the test case. The developing session reads the test cases of its task, and its own reads would return the scenarios with them.

Rejected: memory records of the agent tooling. The tooling pulls the records of a task's areas into the context of the session that works it.

Rejected: a private repository. Every developer's machine would hold a clone on disk, within reach of the session.

Rejected: encrypting the scenarios. The agents share one system user and one Odoo login, so a seal on one machine protects no more than the connector gate does.

**What differs from 16.0.**

- 16.0 gives Project / User every operation on scenarios and results and has `project.task.access.mixin` filter each by read access on its task. Here they have the two access rights of a line (ADR 0007): read with `[('task_id', 'access', 'read')]`, create, write and delete with `[('task_id', 'access', 'write')]`. A user who may only read a task reads its scenarios and results and changes none, and a scenario or a result moved to another task takes write access to that task.
- A result is named by its `display_name`, computed from the name of its scenario in sudo, where 16.0 overrides `name_get`.

**Consequences.**

- In Odoo, a user who can read a task reads its scenarios; keeping them from the developing session rests on the agent tooling's gate.
  - 2026-12-15: from 20.0.2.31.1 deleting a scenario, or its task, needs the right to delete each of its results, those on tasks the user cannot read included: the database would delete them with it. Archiving keeps them. A result created, or moved to another scenario, names a scenario its writer can read.
- A copy of the database has no scenario and no result: a test on it creates its own.
- A test case that a result names stays on the task of that result, and a module that a scenario names stays in the module list.
- A task copy takes no scenario and no result, and its copied test cases are not From holdout.
- The metric counts every row, also of tasks its caller cannot read, for any reader of judge runs.

Reversal cost: drop the three models and the neutralization file; the scenarios, results, labels and judge runs go with their tables unless exported first. Test cases keep From holdout as a plain flag.
