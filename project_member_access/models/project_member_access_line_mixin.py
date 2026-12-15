from odoo import _, models
from odoo.exceptions import UserError


class ProjectMemberAccessLineMixin(models.AbstractModel):
    _name = "project.member.access.line.mixin"
    _description = "Task Line Under Member Access Rules"

    def write(self, vals):
        result = super().write(vals)
        if "project_id" in vals:
            self._check_project_is_task_project()
        return result

    def _check_access(self, operation):
        """The rules read a line deleted meanwhile, which fails: core lets a missing
        record through, past the access rights of the model.
        """
        existing_lines = self.exists()
        if existing_lines == self:
            return super()._check_access(operation)
        refusal = super(ProjectMemberAccessLineMixin, self.browse())._check_access(operation)
        if refusal:
            return self, refusal[1]
        return super(ProjectMemberAccessLineMixin, existing_lines)._check_access(operation)

    def _apply_ir_rules(self, query, mode="read"):
        # the rules of other operations read the stored project of a line, which core flushes for read rules only
        if mode != "read" and not self.env.su:
            self.flush_model(["project_id", "task_id"])
        return super()._apply_ir_rules(query, mode)

    def _check_project_is_task_project(self):
        """The rules read the stored project of a line: written without its task, core keeps
        it as given (create recomputes it from the task, so only a write is checked).
        """
        if self.env.su:
            return
        if self.sudo().filtered(lambda line: line.project_id != line.task_id.project_id):
            raise UserError(
                _(
                    "Checklist items, question rows, test cases, sessions, holdout scenarios and holdout"
                    " results take the project of their task: it is not set on its own."
                )
            )
