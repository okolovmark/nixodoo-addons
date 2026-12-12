from odoo import Command, api, models


class ProjectTaskRecurrence(models.Model):
    _inherit = "project.task.recurrence"

    @api.model
    def _create_next_occurrences_values(self, recurrence_by_task):
        """In a Private project the next task of a recurrence, and each of its
        sub-tasks (core builds their values with this method too), takes only
        the assignees who are still members of it. The task it repeats may keep
        one removed since, whom the project refuses on a new task, and the
        refusal would take the closing of that task with it. Odoo 19 builds the
        next task from the copy data of the task repeated, its project and its
        assignees among them: the values set the assignees kept.
        """
        values_list = super()._create_next_occurrences_values(recurrence_by_task)
        for task, values in zip(recurrence_by_task, values_list):
            project = self.env["project.project"].sudo().browse(values.get("project_id") or task.project_id.id)
            assignees = task.sudo().user_ids
            if project.access_mode == "private" and assignees:
                values["user_ids"] = [Command.set((assignees & project.member_user_ids).ids)]
        return values_list
