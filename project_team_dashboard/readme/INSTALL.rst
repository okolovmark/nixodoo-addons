Installing the module needs nothing else. The install creates the planned
date columns of the task when ``project_timeline`` has not created them,
empty, and rolls the planned dates of every task with sub-tasks up from
them; it logs ``Planned dates rolled up from sub-tasks on <n> tasks``.

It then records, for every task, the planned end and project its Deadline
follows, and sets the Deadline of the open tasks of AI-driven projects to
the day of their planned end (*Configuration*, AI-driven Project), without
changing their last-updated date; it logs ``Deadline aligned with the
planned end on <n> open tasks of AI-driven projects``.
