# The Gantt import writes only the cells changed since the export, all or nothing

Status: accepted (2026-12-28)

The Excel file of the Gantt chart could not be imported again, so a plan reworked in Excel was typed into Odoo by hand. A file leaves Odoo for days: by the time it returns, others have moved tasks, and a plain import would put every old value back.

**The export keeps what it wrote.** A hidden sheet, `gantt_source`, holds the exported text of each cell. The import compares the file with it and writes only the cells a person changed. A cell changed on both sides is a question to the user, never a silent overwrite. A file without the sheet, the template or one made by hand, is compared with the present tasks.

**A task is found by its key.** A row without one creates a task. A key in more rows than the export wrote is an error: a row copied to make a new task would else overwrite the first. A task missing from the file is left alone: a filtered export or a deleted row must not delete work.

**All or nothing.** One row with an error stops the import. Half an imported plan is hard to repeat: the second file would no longer match.

**The preview is the import, undone.** `project.gantt.import` applies the file in a savepoint and rolls it back. Constraints, access rules and auto-scheduling answer as they will on the import, the preview shows what the tasks become, and no second set of checks can drift from them. A rollback does not take back what has left the database: during a trial `project.task` notifies nobody, calls waiting for the commit are dropped, and no task key is drawn from its sequence. The import reads the file again; no draft is stored.

**Nothing is made up.** An unknown stage, tag or person is an error, not a new record: a typing error would become master data.

**A parent is of the same project.** Core moves a sub-task along to the project of its parent and gives it a new key there; a file would move tasks, and dates, in projects its user does not manage.

**Who may import**: a Project Administrator, the project's manager and, in a project with roles, its Admin members. The rules on `project.task` alone would let an assignee rewrite the plan of a whole project by a file.

Rejected:

- Core's import (`base_import`): it finds a record by its external or database id, writes every cell, and knows neither the layout of the chart nor what changed since the export.
- Writing every cell of the file: it undoes the work of others since the export.
- A wizard model with stored lines: it keeps copies of tasks beyond their access rules and needs a clean-up.

**Consequences.** A row of the file that Odoo answers with an error shows only that error, as later checks of the same row did not run. A file saved by a program that drops hidden sheets is compared with the present values, without questions.

Reversal cost: the model, the dialog and the hidden sheet go; exported files stay readable.
