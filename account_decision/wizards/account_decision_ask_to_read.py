from odoo import _, fields, models


class AccountDecisionAskToRead(models.TransientModel):
    _name = "account.decision.ask.to.read"
    _description = "Ask to Read an Accounting Decision"

    decision_id = fields.Many2one("account.decision", required=True, ondelete="cascade")
    user_ids = fields.Many2many(
        "res.users",
        string="Readers",
        required=True,
        domain="[('share', '=', False)]",
        help="Each reader gets a To Read activity on the decision, shown in the top bar until they mark it as read.",
    )

    def action_ask(self):
        self.ensure_one()
        asked_users = self.decision_id._ask_to_read(self.user_ids)
        messages = [
            message % ", ".join(users.sudo().mapped("name"))
            for message, users in (
                (_("Asked to read: %s."), asked_users),
                (_("Already asked and not read yet: %s."), self.user_ids - asked_users),
            )
            if users
        ]
        return {
            "type": "ir.actions.client",
            "tag": "display_notification",
            "params": {
                "type": "success" if asked_users else "info",
                "message": " ".join(messages),
                "next": {"type": "ir.actions.act_window_close"},
            },
        }
