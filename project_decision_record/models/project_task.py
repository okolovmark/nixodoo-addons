from odoo import fields, models


class ProjectTask(models.Model):
    _inherit = "project.task"

    # Written here, a link is a write of the task: the records it links are not written.
    decision_record_ids = fields.Many2many(
        "project.decision.record",
        "project_decision_record_project_task_rel",
        "task_id",
        "decision_record_id",
        string="Decision Records",
        groups="project.group_project_user",
        copy=False,
    )
