from odoo import models


class ProjectDecisionRecord(models.Model):
    _inherit = "project.decision.record"

    def _notify_get_recipients(self, message, msg_vals, **kwargs):
        recipients_data = super()._notify_get_recipients(message, msg_vals, **kwargs)
        # Sudo: a follower of a decision record may not read its project.
        return self.sudo().project_id._filter_reading_recipients(self, recipients_data)
