from odoo import fields, models


class ProjectDecisionRecordSupersede(models.TransientModel):
    _name = "project.decision.record.supersede"
    _description = "Supersede a Decision Record"

    decision_record_id = fields.Many2one("project.decision.record", required=True, ondelete="cascade")
    project_id = fields.Many2one(related="decision_record_id.project_id")
    superseded_by_id = fields.Many2one(
        "project.decision.record",
        string="Replacement",
        required=True,
        ondelete="cascade",
        domain="[('project_id', '=', project_id), ('id', '!=', decision_record_id),"
        " ('state', 'in', ('accepted', 'superseded'))]",
        help="The record that replaces this one: an Accepted or Superseded record of the same project.",
    )

    def action_supersede(self):
        self.ensure_one()
        self.decision_record_id.write({"state": "superseded", "superseded_by_id": self.superseded_by_id.id})
        return {"type": "ir.actions.act_window_close"}
