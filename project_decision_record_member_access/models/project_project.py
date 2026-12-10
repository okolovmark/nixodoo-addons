from odoo import _, models
from odoo.exceptions import AccessError

from odoo.addons.project_member_access.models.project_member import RESTRICTED_ACCESS_MODES


class ProjectProject(models.Model):
    _inherit = "project.project"

    def _may_manage_decision_records(self):
        """In a Public or Private project, its Editors and Admins manage its decision records too."""
        return super()._may_manage_decision_records() or (
            self.access_mode in RESTRICTED_ACCESS_MODES and self.env.user in self.editor_user_ids
        )

    def _check_may_create_decision_records(self):
        """The create rule would refuse the record after its number is drawn, and without a reason."""
        super()._check_may_create_decision_records()
        if self.access_mode not in RESTRICTED_ACCESS_MODES or self.env.su:
            return
        user = self.env.user
        if user in self.contributor_user_ids or user._is_system() or user.has_group("project.group_project_manager"):
            return
        raise AccessError(
            _(
                "Only a Contributor, Editor or Admin of the project %s can create decision records in it. Ask an"
                " Admin of the project for the role."
            )
            % self.name
        )
