from odoo import api, fields, models


class ProjectTask(models.Model):
    _inherit = "project.task"

    # Computed, not the other side of task_ids: written here, a link would skip the rules of the decision.
    accounting_decision_ids = fields.Many2many(
        "account.decision",
        compute="_compute_accounting_decision_ids",
        string="Accounting Decisions",
        groups="account.group_account_invoice,account.group_account_readonly",
    )

    @api.depends_context("uid", "allowed_company_ids")
    def _compute_accounting_decision_ids(self):
        """No path leads from a task to its decisions: account.decision invalidates the field on each change."""
        decisions = self.env["account.decision"].search([("task_ids", "in", self.ids)])
        # Sudo: the tasks of a decision are for project users only.
        task_ids_by_decision = {decision: set(decision.sudo().task_ids.ids) for decision in decisions}
        for task in self:
            task.accounting_decision_ids = decisions.filtered(
                lambda decision, task_id=task._origin.id: task_id in task_ids_by_decision[decision]
            )
