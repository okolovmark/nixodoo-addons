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

    def _may_create_decision_records(self):
        """The create rule, evaluated on a new record of the project."""
        may_create = super()._may_create_decision_records()
        if not may_create or self.env.su:
            return may_create
        create_domain = self.env.user._project_member_access_domain("project.decision.record", "create")
        return bool(self.env["project.decision.record"].new({"project_id": self.id}).filtered_domain(create_domain))

    def _check_may_create_decision_records(self):
        """The create rule, evaluated before the number is drawn: after, it would refuse the record
        without a reason.
        """
        super()._check_may_create_decision_records()
        if self._may_create_decision_records():
            return
        raise AccessError(
            _(
                "Only a Contributor, Editor or Admin of the project %s can create decision records in it. Ask an"
                " Admin of the project for the role."
            )
            % self.name
        )
