from collections import defaultdict

from odoo import api, fields, models
from odoo.exceptions import ValidationError

from .task_line import check_task_line_move

TESTCASE_STATES = {
    "not_run": "Not run",
    "passed": "Passed",
    "failed": "Failed",
    "waiting": "Waiting",
    "disputed": "Disputed",
    "not_applicable": "Not applicable",
}
VERIFICATION_KINDS = {
    "judge": "Judge",
    "manual": "Manual",
    "automated": "Automated test",
    "demo": "Demo",
}
VERIFICATION_FIELDS = ("verified_by_id", "verified_on", "verification_kind")


class ProjectTaskTestcase(models.Model):
    _name = "project.task.testcase"
    _description = "Testcase"
    _inherit = ["project.task.image.mixin", "project.verification.mixin"]

    sequence = fields.Integer(string="Sequence", default=10)
    state = fields.Selection(
        selection=list(TESTCASE_STATES.items()),
        string="Status",
        required=True,
        copy=False,
        default="not_run",
    )
    # copy=True: a copied task carries its cases under their own name, not "name (copy)"
    name = fields.Char(required=True, copy=True)
    steps_to_execute = fields.Html()
    expected_results = fields.Html()
    comments = fields.Html()
    verification_kind = fields.Selection(
        selection=list(VERIFICATION_KINDS.items()),
        string="Verification",
        copy=False,
    )
    test_reference = fields.Char(
        string="Automated test reference",
        copy=False,
        help="The automated test that verifies this case, e.g. a test selector such as /module:TestClass.test_method",
    )
    is_from_holdout = fields.Boolean(
        string="From holdout",
        copy=False,
        help="Made from a failed holdout scenario.",
    )
    project_id = fields.Many2one("project.project", related="task_id.project_id", store=True)
    task_id = fields.Many2one("project.task", "Task", ondelete="cascade", required=True, index=True)
    task_state = fields.Char(string="Task state", related="task_id.stage_id.name", readonly=True)

    @api.constrains("task_id")
    def _check_holdout_result_task(self):
        """A case that a holdout result names stays on the task the scenario ran on."""
        # Sudo: the mover of a case need not read the holdout results naming it.
        results = self.env["project.holdout.result"].sudo().search([("testcase_id", "in", self.ids)])
        moved_cases = results.filtered(lambda result: result.testcase_id.task_id != result.task_id).testcase_id
        if moved_cases:
            raise ValidationError(
                self.env._(
                    "A test case a holdout result names stays on the task the scenario ran on: clear the"
                    " result's Test Case first. Test cases: %s",
                    ", ".join(moved_cases.mapped("name")),
                )
            )

    @api.model_create_multi
    def create(self, vals_list):
        return super().create([self._prepare_result_values(vals) for vals in vals_list])

    def write(self, vals):
        check_task_line_move(self, vals)
        return super().write(self._prepare_result_values(vals))

    def action_set_passed(self):
        return self._set_manual_result("passed")

    def action_set_failed(self):
        return self._set_manual_result("failed")

    def action_set_waiting(self):
        return self._set_manual_result("waiting")

    def action_set_not_applicable(self):
        return self._set_manual_result("not_applicable")

    def action_set_not_run(self):
        """Take the result back: no Manual here, the write clears the verification."""
        return self.write({"state": "not_run"})

    def _set_manual_result(self, state):
        """A result given with a button (the task's case list or cards, the
        form of a case opened from the Test Cases menu) is a person's verdict:
        Manual, unless the case already says how it is verified.
        """
        unset_cases = self.filtered(lambda record: not record.verification_kind)
        unset_cases.write({"state": state, "verification_kind": "manual"})
        return (self - unset_cases).write({"state": state})

    def _prepare_result_values(self, vals):
        """Return vals with a Not run vals give clearing the verification,
        whatever vals give with it: a case prepared Not run by default keeps its
        Verification. project.verification.mixin stamps a verified state.
        """
        if vals.get("state") == "not_run":
            return {**vals, **dict.fromkeys(VERIFICATION_FIELDS, False)}
        return vals

    def _get_task_copy_values(self, keep_progress):
        """The values of a copy of each case for a copy of its task: it keeps
        its automated test reference, and with keep_progress its result,
        verification included, and its comments; else it is Not run without
        comments. A Not run case gets its verification back after the copy,
        see _write_verifications_on_copies.
        """
        return [
            {
                **values,
                "test_reference": case.test_reference,
                **(case._get_result_values() if keep_progress else {"state": "not_run", "comments": False}),
            }
            for case, values in zip(self, self.copy_data())
        ]

    def _get_result_values(self):
        """The result of this case as values for a copy of it, verification included."""
        self.ensure_one()
        return {
            "state": self.state,
            "verified_by_id": self.verified_by_id.id,
            "verified_on": self.verified_on,
            "verification_kind": self.verification_kind,
        }

    @api.model
    def _write_verifications_on_copies(self, case_pairs, keep_progress):
        """Write the verification of each Not run case of case_pairs, pairs of
        a case and its copy, on the copy: one write per set of values, in the
        environment of self. The copy is created with its state, as a default
        may be another one, and a Not run given takes the verification back; a
        verification written alone stays. Without keep_progress only the
        Verification is written: how a case is to be verified is part of
        preparing it, as its Automated test reference, while Verified by and
        Verified on stamp a result.
        """
        field_names = VERIFICATION_FIELDS if keep_progress else ("verification_kind",)
        copy_ids_per_values = defaultdict(list)
        for case, case_copy in case_pairs:
            result_values = case._get_result_values()
            verification_values = tuple((fname, result_values[fname]) for fname in field_names)
            if case.state == "not_run" and any(value for _fname, value in verification_values):
                copy_ids_per_values[verification_values].append(case_copy.id)
        for verification_values, copy_ids in copy_ids_per_values.items():
            self.browse(copy_ids).write(dict(verification_values))
