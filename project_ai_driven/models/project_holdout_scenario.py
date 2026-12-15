from odoo import api, fields, models
from odoo.exceptions import ValidationError

from .project_module_mixin import INSTALLED_MODULE_STATES
from .task_line import check_task_line_move


class ProjectHoldoutScenario(models.Model):
    _name = "project.holdout.scenario"
    _description = "Holdout Scenario"
    _inherit = ["project.module.mixin"]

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
                self.env._(
                    "A library scenario names its module: %s", ", ".join(scenarios_without_module.mapped("name"))
                )
            )

    @api.model_create_multi
    def create(self, vals_list):
        scenarios = super().create(vals_list)
        scenarios._check_modules_installed(scenarios.module_id)
        return scenarios

    def write(self, vals):
        check_task_line_move(self, vals)
        added_module = self._get_added_module(vals)
        result = super().write(vals)
        self._check_modules_installed(added_module)
        return result

    def _get_added_module(self, vals):
        """The module vals give, where a scenario written does not name it yet."""
        if "module_id" not in vals:
            return self.env["ir.module.module"]
        module = self.env["ir.module.module"].browse(vals["module_id"])
        return module if any(record.module_id != module for record in self) else module.browse()
