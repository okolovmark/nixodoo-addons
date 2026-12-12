from werkzeug.exceptions import NotFound

from odoo import http
from odoo.http import request

from odoo.addons.mail.controllers.message_reaction import MessageReactionController
from odoo.addons.mail.models.discuss.mail_guest import add_guest_to_context
from odoo.addons.mail.tools.discuss import Store


class AiAssistantMessageReactionController(MessageReactionController):
    @http.route()
    @add_guest_to_context
    def mail_message_reaction(self, message_id, content, action, **kwargs):
        """Odoo 18's reaction, on the message `_get_reactable` finds."""
        message = request.env["mail.message"]._get_reactable(int(message_id), **kwargs)
        if not message:
            raise NotFound()
        partner, guest = self._get_reaction_author(message, **kwargs)
        if not partner and not guest:
            raise NotFound()
        store = Store()
        # sudo: mail.message - access mail.message.reaction through an accessible message is allowed
        message.sudo()._message_reaction(content, action, partner, guest, store)
        return store.get_result()
