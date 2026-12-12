from odoo import models


class MailMessage(models.Model):
    _inherit = "mail.message"

    def _validate_access_for_current_persona(self, operation):
        """A reaction on the AI Assistant's answer to the reacting employee's own question is its feedback: it
        needs a read of the message alone, also on a record they may only read. Odoo 17 calls this for reactions
        only, before it writes the reaction in sudo."""
        if operation == "write" and len(self) == 1 and not self.env.su and self._is_own_ai_answer():
            self.check_access_rights("read")
            self.check_access_rule("read")
            return True
        return super()._validate_access_for_current_persona(operation)

    def _message_reaction(self, content, action):
        result = super()._message_reaction(content, action)
        self.env["ai.assistant.exchange"]._ask_ai_feedback_changed(self)
        return result

    def _is_own_ai_answer(self):
        self.ensure_one()
        return bool(
            self.env["ai.assistant.exchange"]
            .sudo()
            .search_count([("answer_message_id", "=", self.id), ("user_id", "=", self.env.uid)], limit=1)
        )
