from odoo import _, models
from odoo.exceptions import AccessError, UserError

from .account_decision import TO_READ_TYPE

DECISION_MODEL = "account.decision"
FIXED_READING_FIELDS = ("user_id", "activity_type_id", "res_model_id", "res_model", "res_id")


class MailActivity(models.Model):
    _inherit = "mail.activity"

    def write(self, values):
        self._check_fixed_reading_fields(values)
        return super().write(values)

    def _action_done(self, feedback=False, attachment_ids=None):
        self._check_reading_done_by_assignee()
        return super()._action_done(feedback=feedback, attachment_ids=attachment_ids)

    def _filter_access_rules(self, operation):
        return super()._filter_access_rules(operation) - self._get_readings_of_others(operation)

    def _filter_access_rules_python(self, operation):
        return super()._filter_access_rules_python(operation) - self._get_readings_of_others(operation)

    def _get_readings_of_others(self, operation):
        """A decision opens its activities to every reader; a To Read one belongs to its reader and who asked."""
        if operation not in ("write", "unlink"):
            return self.browse()
        user = self.env.user
        return self._get_decision_readings().filtered(
            lambda reading: user not in reading.sudo().user_id | reading.sudo().create_uid
        )

    def _get_decision_readings(self):
        """The To Read activities of accounting decisions, none for the superuser: its flows are not restricted."""
        if self.env.su:
            return self.browse()
        on_decisions = self.filtered(lambda activity: activity.sudo().res_model == DECISION_MODEL)
        if not on_decisions:
            return on_decisions
        to_read_type = self.env.ref(TO_READ_TYPE, raise_if_not_found=False)
        return on_decisions.filtered(lambda activity: to_read_type and activity.sudo().activity_type_id == to_read_type)

    def _check_reading_done_by_assignee(self):
        for reading in self._get_decision_readings().sudo():
            if reading.user_id != self.env.user:
                raise AccessError(
                    _("Only %(reader)s can mark %(decision)s as read. If the reading is not needed, cancel it instead.")
                    % {"reader": reading.user_id.name, "decision": reading.res_name}
                )

    def _check_fixed_reading_fields(self, values):
        fixed_values = {name: values[name] for name in FIXED_READING_FIELDS if name in values}
        if not fixed_values:
            return
        for reading in self._get_decision_readings().sudo():
            for field_name, value in fixed_values.items():
                field = self._fields[field_name]
                former_value = field.convert_to_cache(reading[field_name], reading)
                if field.convert_to_cache(value, reading) != former_value:
                    raise UserError(
                        _(
                            "The request to read %s cannot be moved to another user, activity type or record."
                            " Cancel it and ask again."
                        )
                        % reading.res_name
                    )
