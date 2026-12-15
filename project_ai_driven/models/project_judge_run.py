from collections import Counter

from odoo import api, fields, models
from odoo.exceptions import UserError

RESULT_COUNT_FIELDS = ("passed", "failed", "not_run", "waiting", "disputed")
# Holdout scenarios block once this many failures are labelled and two thirds of them are real bugs.
BLOCKING_BAR_MIN_LABELS = 10


def get_ratio(numerator, denominator, scale=1):
    return numerator * scale / denominator if denominator else None


class ProjectJudgeRun(models.Model):
    _name = "project.judge.run"
    _description = "Judge Run"
    _order = "create_date desc, id desc"
    _rec_name = "session_id"

    task_ids = fields.Many2many("project.task", string="Tasks")
    session_id = fields.Char("Session", help="The developing session that ran the judge.")
    is_round_first = fields.Boolean("First of its Round", help="The first judge run of a QC round.")
    passed = fields.Integer()
    failed = fields.Integer()
    not_run = fields.Integer("Not run")
    waiting = fields.Integer()
    disputed = fields.Integer()
    from_holdout = fields.Integer("From holdout", help="The test cases made from failed holdout scenarios.")
    tokens = fields.Integer()
    duration_seconds = fields.Integer("Duration (seconds)")
    cases = fields.Integer(
        compute="_compute_cases", store=True, help="Passed, Failed, Not run, Waiting and Disputed together."
    )

    @api.depends(*RESULT_COUNT_FIELDS)
    def _compute_cases(self):
        for record in self:
            record.cases = sum(record[fname] for fname in RESULT_COUNT_FIELDS)

    @api.model
    def get_acceptance_metric(self, date_from, date_to):
        """Aggregates of judge runs, judged test cases and holdout results from
        date_from up to, not including, date_to (date strings, in UTC). Judge
        runs count by their creation, test cases and results by Verified on,
        holdout hits by the creation of their case; a ratio of nothing is None.

        Counts every row (sudo) for a caller who reads judge runs.
        """
        self.browse().check_access("read")
        if not (date_from and date_to):
            raise UserError(self.env._("The acceptance metric needs both ends of its window: date_from and date_to."))
        window_start = fields.Datetime.to_datetime(date_from)
        window_end = fields.Datetime.to_datetime(date_to)
        runs = self.sudo().search([("create_date", ">=", window_start), ("create_date", "<", window_end)])
        return {
            **runs._get_run_metrics(),
            **self._get_testcase_metrics(window_start, window_end),
            **self._get_holdout_result_metrics(window_start, window_end),
        }

    def _get_run_metrics(self):
        round_first_runs = self.filtered("is_round_first")
        round_first_cases = sum(round_first_runs.mapped("cases"))
        round_first_failed = sum(round_first_runs.mapped("failed"))
        return {
            "judge_runs": len(self),
            "judge_tokens_per_run": get_ratio(sum(self.mapped("tokens")), len(self)),
            "judge_seconds_per_run": get_ratio(sum(self.mapped("duration_seconds")), len(self)),
            "round_first_cases": round_first_cases,
            "round_first_failed": round_first_failed,
            "judge_overturned_per_100": get_ratio(round_first_failed, round_first_cases, scale=100),
            # archived tasks were judged all the same
            "judged_task_ids": sorted(self.with_context(active_test=False).task_ids.ids),
        }

    @api.model
    def _get_testcase_metrics(self, window_start, window_end):
        testcases = self.env["project.task.testcase"].sudo()
        verified_domain = [("verified_on", ">=", window_start), ("verified_on", "<", window_end)]
        created_domain = [("create_date", ">=", window_start), ("create_date", "<", window_end)]
        return {
            "judge_cases": testcases.search_count([("verification_kind", "=", "judge"), *verified_domain]),
            "holdout_hits": testcases.search_count([("is_from_holdout", "=", True), *created_domain]),
            "disputed_cases": testcases.search_count([("state", "=", "disputed"), *verified_domain]),
        }

    @api.model
    def _get_holdout_result_metrics(self, window_start, window_end):
        results = self.env["project.holdout.result"].sudo()
        verified_domain = [("verified_on", ">=", window_start), ("verified_on", "<", window_end)]
        label_counts = Counter(results.search([("state", "=", "failed"), *verified_domain]).mapped("label"))
        real_bugs = label_counts["real_bug"]
        labeled_failures = real_bugs + label_counts["invented"]
        return {
            "labeled_failures": labeled_failures,
            "real_bugs": real_bugs,
            "invented": label_counts["invented"],
            "unlabeled_failures": label_counts[False],
            "scenario_precision": get_ratio(real_bugs, labeled_failures),
            "disputed_scenarios": results.search_count([("state", "=", "disputed"), *verified_domain]),
            "blocking_bar_met": labeled_failures >= BLOCKING_BAR_MIN_LABELS and real_bugs * 3 >= labeled_failures * 2,
        }
