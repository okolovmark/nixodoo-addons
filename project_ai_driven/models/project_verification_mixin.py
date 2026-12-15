from odoo import api, fields, models

VERIFIED_STATES = ("passed", "failed", "disputed")


class ProjectVerificationMixin(models.AbstractModel):
    """A result in a state field, which the model provides. A create or a write
    giving a verified state, given or taken from a default, is a new verification
    by the user who gives it (sudo keeps the user), now, where the values name no
    verifier or date.
    """

    _name = "project.verification.mixin"
    _description = "Result Stamped with its Verification"

    verified_by_id = fields.Many2one("res.users", string="Verified by", copy=False)
    verified_on = fields.Datetime(string="Verified on", copy=False)

    @api.model_create_multi
    def create(self, vals_list):
        default_state = self._get_created_default_state(vals_list)
        return super().create([self._with_verification_stamp(vals, default_state) for vals in vals_list])

    def write(self, vals):
        return super().write(self._with_verification_stamp(vals))

    @api.model
    def _get_created_default_state(self, vals_list):
        """The state a create gives a record sent without one: a context or user default included."""
        if all("state" in vals for vals in vals_list):
            return False
        return self.default_get(["state"]).get("state")

    def _with_verification_stamp(self, vals, default_state=False):
        if vals.get("state", default_state) not in VERIFIED_STATES:
            return vals
        return {"verified_by_id": self.env.user.id, "verified_on": fields.Datetime.now(), **vals}
