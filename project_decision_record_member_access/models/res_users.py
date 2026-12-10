from odoo import models
from odoo.osv import expression

DECISION_RECORD_MODEL = "project.decision.record"


class ResUsers(models.Model):
    _inherit = "res.users"

    def _get_project_member_access_paths(self):
        return {**super()._get_project_member_access_paths(), DECISION_RECORD_MODEL: ("project_id", None)}

    def _get_project_member_access_own(self, model_name):
        """A decision record has no assignees: it is its author's own while they are a Contributor there."""
        if model_name != DECISION_RECORD_MODEL:
            return super()._get_project_member_access_own(model_name)
        return expression.AND(
            [[("create_uid", "=", self.id)], self._get_project_member_access_held(model_name, "contributor_user_ids")]
        )

    def _get_project_member_access_allow(self, model_name, operation):
        """Project Administrators act on every decision record of a Public or Private project,
        and its Contributors create them.
        """
        if model_name != DECISION_RECORD_MODEL or operation == "read":
            return super()._get_project_member_access_allow(model_name, operation)
        if self.has_group("project.group_project_manager"):
            return expression.TRUE_DOMAIN
        if operation == "create":
            return expression.AND(
                [
                    self._get_project_member_access_readable(model_name),
                    self._get_project_member_access_held(model_name, "contributor_user_ids"),
                ]
            )
        return super()._get_project_member_access_allow(model_name, operation)
