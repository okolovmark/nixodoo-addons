from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError

from odoo.addons.project_ai_driven.models.project_member import RESTRICTED_ACCESS_MODES


class ProjectProject(models.Model):
    _inherit = "project.project"

    decision_record_sequence_id = fields.Many2one(
        "ir.sequence", string="Decision Record Sequence", ondelete="restrict", copy=False
    )
    decision_record_count = fields.Integer(string="Decision Records", compute="_compute_decision_record_count")

    # No field of the project to depend on: the records point at it, and the count is the reader's.
    @api.depends()
    @api.depends_context("uid")
    def _compute_decision_record_count(self):
        """The records the reader reads: the button opens them as the reader."""
        DecisionRecord = self.env["project.decision.record"]
        counts = {}
        if DecisionRecord.has_access("read"):
            groups = DecisionRecord._read_group([("project_id", "in", self.ids)], ["project_id"], ["__count"])
            counts = {project.id: count for project, count in groups}
        for project in self:
            project.decision_record_count = counts.get(project._origin.id, 0)

    def unlink(self):
        # The sequence goes after its project: the project's foreign key restricts its deletion.
        sequences = self.sudo().decision_record_sequence_id
        result = super().unlink()
        sequences.unlink()
        return result

    def action_view_decision_records(self):
        self.ensure_one()
        action = self.env["ir.actions.act_window"]._for_xml_id("project_decision_record.project_decision_record_action")
        action["domain"] = [("project_id", "=", self.id)]
        action["context"] = {"default_project_id": self.id}
        return action

    def _may_manage_decision_records(self):
        """Whether the current user accepts, supersedes and retires the project's decision records,
        changes them once accepted, and creates them in another state or with a number of their own:
        a Project Administrator, and in a Public or Private project its Editors and Admins.
        """
        self.ensure_one()
        user = self.env.user
        return (
            self.env.su
            or user._is_system()
            or user.has_group("project.group_project_manager")
            or (self.access_mode in RESTRICTED_ACCESS_MODES and user in self.editor_user_ids)
        )

    def _may_create_decision_records(self):
        """Whether the current user may create a decision record in the project, beyond the create
        right: the form tells it before the save, and the create is refused on it. It is the create
        access row, evaluated on a new record of the project.
        """
        self.ensure_one()
        if self.env.su:
            return True
        create_domain = self.env.user._project_member_access_domain("project.decision.record", "create")
        return bool(self.env["project.decision.record"].new({"project_id": self.id}).filtered_domain(create_domain))

    def _check_may_create_decision_records(self):
        """Refuse the current user a new decision record of the project before its number is drawn:
        a number drawn is never drawn again. The superuser is never refused.
        """
        self.ensure_one()
        if not self.env.su and not self._may_create_decision_records():
            raise AccessError(self._get_decision_record_create_refusal())

    def _get_decision_record_create_refusal(self):
        self.ensure_one()
        return (
            self.env._(
                "Only a Contributor, Editor or Admin of the project %s can create decision records in it. Ask an"
                " Admin of the project for the role."
            )
            % self.name
        )

    def _check_decision_record_key(self):
        self.ensure_one()
        if not self.key:
            raise ValidationError(
                self.env._(
                    "The project %s has no key, so it cannot hold decision records. Give the project a key first."
                )
                % self.name
            )

    def _get_next_decision_record_number(self):
        return int(self._get_decision_record_sequence().next_by_id())

    def _reserve_decision_record_number(self, number):
        sequence = self._get_decision_record_sequence()
        if number >= sequence.number_next_actual:
            sequence.number_next = number + 1

    def _get_decision_record_sequence(self):
        """Created at the first record of the project. A number once drawn, by a deleted Draft
        too, is never drawn again: the sequence only moves forward.
        """
        self.ensure_one()
        project = self.sudo()
        if not project.decision_record_sequence_id:
            project.decision_record_sequence_id = (
                self.env["ir.sequence"].sudo().create(project._get_decision_record_sequence_values())
            )
        return project.decision_record_sequence_id

    def _get_decision_record_sequence_values(self):
        return {
            "name": "%s %s" % (self.env._("Decision record sequence for project"), self.name),
            "code": "project.decision.record.%s" % self.id,
            "company_id": self.company_id.id,
        }
