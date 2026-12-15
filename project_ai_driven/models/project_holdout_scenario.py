from odoo import _, api, fields, models
from odoo.exceptions import AccessError, ValidationError

from .project_module_mixin import INSTALLED_MODULE_STATES


class ProjectHoldoutScenario(models.Model):
    _name = "project.holdout.scenario"
    _description = "Holdout Scenario"
    _inherit = ["project.task.access.mixin", "project.module.mixin"]

    name = fields.Char(required=True)
    active = fields.Boolean(default=True)
    kind = fields.Selection(
        [("task", "Task scenario"), ("library", "Module library")],
        required=True,
        default="task",
    )
    task_id = fields.Many2one(
        "project.task",
        "Task",
        required=True,
        index=True,
        ondelete="cascade",
        help="The task of a task scenario; of a library scenario, the bug task whose run wrote it.",
    )
    project_id = fields.Many2one("project.project", related="task_id.project_id", store=True)
    # Not restrict, which core refuses toward ir.module.module: _unlink_except_holdout_module refuses instead.
    module_id = fields.Many2one(
        "ir.module.module",
        "Module",
        index=True,
        domain=[("state", "in", INSTALLED_MODULE_STATES)],
        help="The module whose library holds a library scenario.",
    )
    steps_to_execute = fields.Html()
    expected_results = fields.Html()
    result_ids = fields.One2many("project.holdout.result", "scenario_id", string="Results")

    @api.constrains("kind", "module_id")
    def _check_library_module(self):
        """A library scenario names the module whose library holds it."""
        scenarios_without_module = self.filtered(lambda record: record.kind == "library" and not record.module_id)
        if scenarios_without_module:
            raise ValidationError(
                _("A library scenario names its module: %s") % ", ".join(scenarios_without_module.mapped("name"))
            )

    @api.model_create_multi
    def create(self, vals_list):
        scenarios = super().create(vals_list)
        scenarios._check_modules_installed(scenarios.module_id)
        return scenarios

    def write(self, vals):
        added_module = self._get_added_module(vals)
        result = super().write(vals)
        self._check_modules_installed(added_module)
        return result

    # at_uninstall: a client can send the uninstall flag in its context; a real uninstall runs as superuser,
    # which _filter_undeletable_results lets through
    @api.ondelete(at_uninstall=True)
    def _unlink_except_undeletable_results(self):
        """Core checks the caller's access to the scenarios first: the message names readable ones only."""
        blocking = self._filter_undeletable_results()
        if blocking:
            raise AccessError(
                _(
                    "Holdout scenarios with results on tasks you cannot change cannot be deleted:"
                    " archive them instead. Scenarios: %s"
                )
                % ", ".join(blocking.mapped("name"))
            )

    def _filter_undeletable_results(self):
        """The scenarios with a result the caller may not delete.

        The database deletes a scenario's results with it, past their access rules: a library
        scenario's results on tasks the caller cannot read included.
        """
        if self.env.su:
            return self.browse()
        # a search, not result_ids: the cache shares that list with the caller's reads, filtered by its rules
        results = self.env["project.holdout.result"].sudo().search([("scenario_id", "in", self.ids)]).with_env(self.env)
        if not results:
            return self.browse()
        if not results.check_access_rights("unlink", raise_exception=False):
            return self & results.sudo().scenario_id
        undeletable = results - results._filter_access_rules_python("unlink")
        return self & undeletable.sudo().scenario_id

    def _get_added_module(self, vals):
        """The module vals give, where a scenario written does not name it yet."""
        if "module_id" not in vals:
            return self.env["ir.module.module"]
        module = self.env["ir.module.module"].browse(vals["module_id"])
        return module if any(record.module_id != module for record in self) else module.browse()
