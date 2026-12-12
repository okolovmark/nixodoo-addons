import functools

from odoo import models
from odoo.osv import expression


class ProjectTaskAccessMixin(models.AbstractModel):
    """A line of a task (its task_id) is found, read, written, deleted and
    created exactly by whoever can read its task, archived or not: see ADR 0007.
    """

    _name = "project.task.access.mixin"
    _description = "Line Following the Access of its Task"

    def write(self, vals):
        result = super().write(vals)
        if "task_id" in vals:
            # again for the task a line moves to: core checked the task it leaves only
            self.check_access("write")
        return result

    def _apply_ir_rules(self, query, mode="read"):
        """check_access does not come through here: see _check_access."""
        super()._apply_ir_rules(query, mode)
        if self.env.su:
            return
        # not an ir.rule, so _flush_search does not flush the field it filters on
        self.flush_model(["task_id"])
        readable_tasks = self.env["project.task"].with_context(active_test=False)._search([], order="id")
        expression.expression([("task_id", "in", readable_tasks)], self.sudo(), self._table, query)

    def _check_access(self, operation):
        result = super()._check_access(operation)
        if self.env.su or (result and not (self - result[0])):
            return result
        forbidden = result[0] if result else self.browse()
        # the task of a line deleted meanwhile cannot be read; core lets such a line through. Sudo: the
        # line's own read checks its access, which this answers.
        existing_lines = (self - forbidden).sudo().exists()
        tasks = self.env["project.task"].browse(existing_lines.task_id.ids)
        readable_task_ids = set(tasks._filtered_access("read").ids)
        hidden_lines = self.browse(existing_lines.filtered(lambda line: line.task_id.id not in readable_task_ids).ids)
        if not hidden_lines:
            return result
        forbidden |= hidden_lines
        return forbidden, functools.partial(self.env["ir.rule"]._make_access_error, operation, forbidden)
