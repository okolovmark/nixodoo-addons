from odoo import _, api, fields, models
from odoo.tools import format_date


class AccountDecisionReplace(models.TransientModel):
    _name = "account.decision.replace"
    _description = "Replace an Accounting Decision"

    decision_id = fields.Many2one("account.decision", required=True, ondelete="cascade")
    company_id = fields.Many2one(related="decision_id.company_id")
    replacement_id = fields.Many2one(
        "account.decision",
        required=True,
        ondelete="cascade",
        domain="[('company_id', '=', company_id), ('id', '!=', decision_id), ('state', '=', 'decided')]",
        help="The decision that replaces this one: a Decided decision of the same company.",
    )
    date_end = fields.Date(
        string="Old Decision Valid Until",
        compute="_compute_date_end",
        help="The last day the replaced decision applies to: the day before its replacement starts.",
    )

    corrected_ids = fields.Many2many(
        "account.decision",
        string="Older Decisions That Also End Earlier",
        compute="_compute_corrected_ids",
        help="Older decisions that would still apply when the replacement starts. They get the same last day.",
    )
    correction_note = fields.Char(compute="_compute_corrected_ids")

    @api.depends("decision_id", "replacement_id", "date_end")
    def _compute_corrected_ids(self):
        for wizard in self:
            corrected_decisions = self.env["account.decision"]
            if wizard.date_end:
                corrected_decisions = wizard.decision_id._get_decisions_to_correct(wizard.replacement_id)
            wizard.corrected_ids = corrected_decisions
            wizard.correction_note = bool(corrected_decisions) and _(
                "The older decisions below also end earlier. Their new last day is %s."
            ) % format_date(self.env, wizard.date_end)

    @api.depends("replacement_id.date_start")
    def _compute_date_end(self):
        for wizard in self:
            replacement = wizard.replacement_id
            wizard.date_end = replacement.date_start and replacement._get_date_end(replacement)

    def action_replace(self):
        self.ensure_one()
        self.decision_id._replace_with(self.replacement_id)
        return {"type": "ir.actions.act_window_close"}
