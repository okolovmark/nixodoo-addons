from odoo import api, models


class MailMessage(models.Model):
    _inherit = "mail.message"

    @api.model
    def _get_reactable(self, message_id, **kwargs):
        """The message the current user reacts on: as Odoo 19's reaction route finds it, with the create access to it,
        or the AI Assistant's answer to the user's own question, whose reaction is their feedback and needs a read of
        the message alone, also on a record they may only read."""
        message = self.browse(message_id).exists()
        if message and not self.env.su and message._is_own_ai_answer() and message.has_access("read"):
            return message
        return self._get_with_access(message_id, mode="create", **kwargs)

    def _message_reaction(self, content, action, partner, guest, store=None):
        result = super()._message_reaction(content, action, partner, guest, store)
        self.env["ai.assistant.exchange"]._ask_ai_feedback_changed(self)
        return result

    def _is_own_ai_answer(self):
        self.ensure_one()
        return bool(
            self.env["ai.assistant.exchange"]
            .sudo()
            .search_count([("answer_message_id", "=", self.id), ("user_id", "=", self.env.uid)], limit=1)
        )
