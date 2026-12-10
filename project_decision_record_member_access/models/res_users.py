from odoo import models
from odoo.osv import expression

from odoo.addons.project_member_access.models.project_member import RESTRICTED_ACCESS_MODES

DECISION_RECORD_MODEL = "project.decision.record"


class ResUsers(models.Model):
    _inherit = "res.users"

    def _project_member_access_domain(self, model_name, operation, grant=False):
        """A decision record has no assignees: the rules of other task lines would look for them."""
        if model_name != DECISION_RECORD_MODEL:
            return super()._project_member_access_domain(model_name, operation, grant=grant)
        self.ensure_one()
        allow = self._get_decision_record_member_access(operation)
        if grant:
            return expression.AND([[("project_id.access_mode", "in", RESTRICTED_ACCESS_MODES)], allow])
        return expression.OR([[("project_id.access_mode", "not in", RESTRICTED_ACCESS_MODES)], allow])

    def _get_decision_record_member_access(self, operation):
        """The decision records of a Public or Private project operation is allowed on, by the
        user's role there: created by its Contributors, changed and deleted by its Editors, and by
        their author while a Contributor there. Project managers and settings admins act on all of them.
        """

        def held(role_field_name):
            return [("project_id.%s" % role_field_name, "in", [self.id])]

        if self._is_system():
            return expression.TRUE_DOMAIN
        if self.share:
            return expression.FALSE_DOMAIN
        if self.has_group("project.group_project_manager"):
            return expression.TRUE_DOMAIN
        readable = expression.OR([[("project_id.access_mode", "=", "public")], held("member_user_ids")])
        if operation == "read":
            return readable
        if operation == "create":
            return expression.AND([readable, held("contributor_user_ids")])
        own_records = expression.AND([[("create_uid", "=", self.id)], held("contributor_user_ids")])
        return expression.AND([readable, expression.OR([own_records, held("editor_user_ids")])])
