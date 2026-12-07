import json
from unittest.mock import patch

from odoo.tests import tagged

from .test_ai_assistant_tools import AssistantCase


@tagged("post_install", "-at_install")
class TestAiDenyListTierReviews(AssistantCase):
    """base_tier_validation lets every internal user read every tier review, comment included: a denied record's
    reviews stay out as its chatter does, and an employee request's as its attachments do."""

    def setUp(self):
        super().setUp()
        if "tier.review" not in self.env:
            self.skipTest("base_tier_validation is not installed")
        bank_account = self.env["res.partner.bank"].create(
            {"account_number": "BE71096123456769", "partner_id": self.partner.id}
        )
        # A model standing in for an employee request, whose reason is private (`_request_models`).
        self.request = self.env["res.partner.industry"].create({"name": "AI Request"})
        self.request_models_patch = patch.object(
            type(self.env["ai.assistant.tools"]), "_request_models", return_value=("res.partner.industry",)
        )
        # The employee reviews: the reviews' stored reviewers link them to the employee's review_ids.
        definition = self.env["tier.definition"].create({"name": "AI Tier", "reviewer_id": self.employee.id})
        Review = self.env["tier.review"]
        self.denied_review, self.request_review, self.shown_review = (
            Review.create({"definition_id": definition.id, **values})
            for values in (
                {
                    "model": "res.partner.bank",
                    "res_id": bank_account.id,
                    "status": "rejected",
                    "comment": "AI tier denied",
                },
                {
                    "model": "res.partner.industry",
                    "res_id": self.request.id,
                    "status": "rejected",
                    "comment": "AI tier ask",
                },
                {"model": "res.partner", "res_id": self.partner.id, "status": "approved", "comment": "AI tier shown"},
            )
        )
        self.reviews = self.denied_review | self.request_review | self.shown_review
        self.assertEqual(
            self.env["tier.review"].with_user(self.employee).search_count([("id", "in", self.reviews.ids)]),
            len(self.reviews),
            "the employee may read every review",
        )

    def test_the_reviews_of_a_denied_record_or_a_request_stay_out(self):
        with self.request_models_patch:
            payload, is_error = self._search_read(
                self.employee, "tier.review", [["id", "in", self.reviews.ids]], ["comment"]
            )
            self.assertFalse(is_error, payload)
            self.assertEqual([row["comment"] for row in payload["records"]], self.shown_review.mapped("comment"))
            payload, is_error = self._search_read(
                self.employee, "tier.review", [["comment", "=like", "AI tier %"]], ["comment"]
            )
            self.assertFalse(is_error, payload)
            self.assertEqual([row["id"] for row in payload["records"]], self.shown_review.ids)
            hidden = self.denied_review | self.request_review
            payload, is_error = self._call(
                self.employee, "read", model="tier.review", ids=hidden.ids, fields=["comment"]
            )
            self.assertFalse(is_error, payload)
            self.assertEqual((payload["records"], payload["not_found"]), ([], hidden.ids))
            payload, is_error = self._call(
                self.employee,
                "read_group",
                model="tier.review",
                domain=json.dumps([["id", "in", self.reviews.ids]]),
                groupby=[],
                measures=[],
                orderby="",
                limit=0,
            )
            self.assertFalse(is_error, payload)
            self.assertEqual(payload["groups"][0]["__count"], len(self.shown_review), "nor are they counted")

    def test_a_filter_through_the_reviews_matches_no_hidden_review(self):
        self.env.flush_all()
        self.employee.invalidate_recordset(["review_ids"])
        self.assertEqual(self.employee.review_ids, self.reviews, "the reviews' stored reviewers link them")
        with self.request_models_patch:
            for review, found_ids in (
                (self.denied_review, []),
                (self.request_review, []),
                (self.shown_review, self.employee.ids),
            ):
                payload, is_error = self._search_read(
                    self.employee,
                    "res.users",
                    [["id", "=", self.employee.id], ["review_ids.comment", "=", review.comment]],
                    ["id"],
                )
                self.assertFalse(is_error, payload)
                self.assertEqual([row["id"] for row in payload["records"]], found_ids, review.comment)

    def test_without_request_models_only_the_denied_record_s_reviews_stay_out(self):
        payload, is_error = self._search_read(self.employee, "tier.review", [["id", "in", self.reviews.ids]], ["id"])
        self.assertFalse(is_error, payload)
        self.assertEqual([row["id"] for row in payload["records"]], (self.request_review | self.shown_review).ids)
