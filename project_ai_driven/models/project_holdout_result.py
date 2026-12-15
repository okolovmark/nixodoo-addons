from odoo import _, api, fields, models
from odoo.exceptions import ValidationError

from .project_task_testcase import TESTCASE_STATES

RESULT_STATES = ("not_run", "passed", "failed", "waiting", "disputed")


class ProjectHoldoutResult(models.Model):
    _name = "project.holdout.result"
    _description = "Holdout Scenario Result"
    _inherit = ["project.task.access.mixin", "project.verification.mixin"]
    _rec_name = "scenario_id"

    scenario_id = fields.Many2one("project.holdout.scenario", "Scenario", required=True, index=True, ondelete="cascade")
    task_id = fields.Many2one(
        "project.task", "Task", required=True, index=True, ondelete="cascade", help="The task the scenario ran on."
    )
    project_id = fields.Many2one("project.project", related="task_id.project_id", store=True)
    kind = fields.Selection(related="scenario_id.kind", store=True)
    module_id = fields.Many2one(related="scenario_id.module_id", store=True)
    state = fields.Selection(
        [(state, TESTCASE_STATES[state]) for state in RESULT_STATES],
        string="Status",
        required=True,
        default="not_run",
    )
    comments = fields.Html()
    label = fields.Selection(
        [("real_bug", "Real bug"), ("invented", "Invented requirement")],
        help="The maintainer's label of a failed result. It judges the requirement, not the run:"
        " a result taken back to Not run keeps it.",
    )
    testcase_id = fields.Many2one(
        "project.task.testcase",
        "Test Case",
        index="btree_not_null",
        help="The visible test case the failure was copied to.",
    )

    _sql_constraints = [
        (
            "scenario_task_unique",
            "UNIQUE(scenario_id, task_id)",
            "A scenario has one result per task: update that result instead.",
        ),
    ]

    @api.constrains("testcase_id", "task_id")
    def _check_testcase_task(self):
        """The test case a failure was copied to is a case of the task the scenario ran on."""
        # Sudo: the writer of a result need not read the task of the case it names.
        results = self.sudo().filtered(
            lambda record: record.testcase_id and record.testcase_id.task_id != record.task_id
        )
        if results:
            raise ValidationError(
                _("The test case of a result belongs to the task the scenario ran on. Results: %s")
                % ", ".join(results.mapped("scenario_id.name"))
            )

    @api.model_create_multi
    def create(self, vals_list):
        # before the constraints, whose messages name the scenarios; a default's too
        missing = any("scenario_id" not in vals for vals in vals_list)
        default = self.default_get(["scenario_id"]).get("scenario_id") if missing else False
        self._check_scenarios_readable([vals.get("scenario_id", default) for vals in vals_list])
        return super().create([self._with_not_run_unstamped(vals) for vals in vals_list])

    def write(self, vals):
        # a result that stays on its scenario keeps it, whoever reads that scenario
        if vals.get("scenario_id") and any(record.scenario_id.id != vals["scenario_id"] for record in self):
            self._check_scenarios_readable([vals["scenario_id"]])
        return super().write(self._with_not_run_unstamped(vals))

    @api.depends("scenario_id.name")
    def _compute_display_name(self):
        """A result is named after its scenario, for every user who can read the result."""
        # The scenario's name only in sudo: a library scenario follows the access of its bug task.
        for record in self:
            record.display_name = record.scenario_id.sudo().name or ""

    @api.model
    def _check_scenarios_readable(self, scenario_ids):
        """A result names a scenario its writer can read: core checks no many2one's target, and the
        result's name and its scenario's delete would reveal or follow a scenario its writer cannot read."""
        scenarios = self.env["project.holdout.scenario"].browse(
            [scenario_id for scenario_id in scenario_ids if scenario_id]
        )
        scenarios.check_access_rights("read")
        scenarios.check_access_rule("read")

    def _with_not_run_unstamped(self, vals):
        """vals with a Not run given taking the verification back, whatever vals give, as on test cases."""
        if vals.get("state") != "not_run":
            return vals
        return {**vals, "verified_by_id": False, "verified_on": False}
