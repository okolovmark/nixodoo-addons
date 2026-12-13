from werkzeug.exceptions import NotFound

from odoo import http
from odoo.http import request

from odoo.addons.mail.controllers.message_reaction import MessageReactionController
from odoo.addons.mail.tools.discuss import Store, add_guest_to_context


class AiAssistantMessageReactionController(MessageReactionController):
    @http.route()
    @add_guest_to_context
    def mail_message_reaction(self, message_id, content, action, **kwargs):
        """Odoo 19's reaction, on the message `_get_reactable` finds."""
        message = request.env["mail.message"]._get_reactable(int(message_id), **self._access_params(message_id, kwargs))
        if not message:
            raise NotFound()
        partner, guest = self._get_reaction_author(message, **kwargs)
        if not partner and not guest:
            raise NotFound()
        store = Store()
        # sudo: mail.message - access mail.message.reaction through an accessible message is allowed
        message.sudo()._message_reaction(content, action, partner, guest, store)
        return store.get_result()

    @classmethod
    def _access_params(cls, message_id, kwargs):
        """The parameters of `kwargs` the message's thread model takes for its access check, as Odoo 19's
        `_get_message_with_access` hands them over."""
        message_su = request.env["mail.message"].sudo().browse(int(message_id)).exists()
        allowed_params = request.env[message_su.model or "mail.thread"]._get_allowed_access_params()
        return {key: value for key, value in kwargs.items() if key in allowed_params}
