from odoo import Command
from odoo.tests.common import tagged

from .common import MemberAccessCommon


@tagged("post_install", "-at_install")
class TestRecurringTasks(MemberAccessCommon):
    def _create_next_occurrences(self, recurrences):
        """Create the next task of each recurrence from its last one, as Odoo 19 does when that task closes."""
        for recurrence in recurrences:
            last_task = recurrence.task_ids.filtered(lambda task: task.parent_id.recurrence_id != recurrence)
            recurrence._create_next_occurrences(last_task.sorted("id")[-1])

    def test_the_next_task_in_a_private_project_takes_the_assignees_still_members(self):
        assignees = self.reader | self.editor
        recurring_tasks = (
            self._create_task(self.private_project, user_ids=[Command.set(assignees.ids)])
            | self._create_task(self.public_project, user_ids=[Command.set((assignees | self.outsider).ids)])
            | self._create_task(self.standard_project, user_ids=[Command.set((assignees | self.outsider).ids)])
        )
        self._create_task(
            self.private_project, parent_id=recurring_tasks[0].id, user_ids=[Command.set(self.reader.ids)]
        )
        recurring_tasks.write({"recurring_task": True, "repeat_unit": "week"})
        self.private_project.member_ids.filtered(lambda member: member.user_id == self.reader).unlink()

        self._create_next_occurrences(recurring_tasks.recurrence_id)

        next_tasks = recurring_tasks.recurrence_id.task_ids - recurring_tasks
        self.assertEqual(next_tasks.project_id, self.projects)
        self.assertEqual(
            [next_tasks.filtered(lambda task: task.project_id == project).user_ids for project in self.projects],
            [assignees | self.outsider, assignees | self.outsider, self.editor],
        )
        private_next_task = next_tasks.filtered(lambda task: task.project_id == self.private_project)
        self.assertEqual(len(private_next_task.child_ids), 1)
        self.assertFalse(private_next_task.child_ids.user_ids)
        self.assertEqual(recurring_tasks[0].user_ids, assignees, "the task repeated keeps its assignees")
