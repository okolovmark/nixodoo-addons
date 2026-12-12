from odoo import Command, models


class ProjectTaskRecurrence(models.Model):
    _inherit = "project.task.recurrence"

    def _create_next_occurrence_values(self, occurrence_from):
        """In a Private project the next task of a recurrence, and each of its
        sub-tasks (core builds their values with this method too), takes only
        the assignees who are still members of it. The task it repeats may keep
        one removed since, whom the project refuses on a new task, and the
        refusal would take the closing of that task with it. Odoo 18 copies the
        task with its project and its assignees: the values given to the copy
        set the assignees kept.
        """
        values = super()._create_next_occurrence_values(occurrence_from)
        project = self.env["project.project"].sudo().browse(values.get("project_id") or occurrence_from.project_id.id)
        assignees = occurrence_from.sudo().user_ids
        if project.access_mode == "private" and assignees:
            values["user_ids"] = [Command.set((assignees & project.member_user_ids).ids)]
        return values
