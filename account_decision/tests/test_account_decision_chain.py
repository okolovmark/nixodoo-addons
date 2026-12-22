from itertools import pairwise

from odoo import fields
from odoo.tests.common import Form, tagged
from odoo.tools import format_date

from .common import AccountDecisionCommon


@tagged("post_install", "-at_install")
class TestAccountDecisionChain(AccountDecisionCommon):
    def _create_chain(self, *starts):
        """Decisions A, B, C... of the given start dates, each replaced by the next one."""
        decisions = [
            self._create_decided("Decision %s" % chr(ord("A") + index), date_start=start)
            for index, start in enumerate(starts)
        ]
        for decision, replacement in pairwise(decisions):
            self._replace(decision, replacement)
        self.env.flush_all()
        self.env.invalidate_all()
        return decisions

    def assertValidUntil(self, decision, day):
        self.assertEqual(fields.Date.to_string(decision.date_end), day)

    def test_an_earlier_replacement_moves_the_last_day_of_the_older_decision(self):
        first, second, third = self._create_chain("2026-03-01", "2027-01-01", "2026-11-01")
        self.assertValidUntil(first, "2026-10-31")
        self.assertValidUntil(second, "2026-10-31")
        self.assertEqual((first.state, first.replaced_by_id), ("replaced", second))
        self.assertEqual([first.is_never_applied, second.is_never_applied], [False, True])
        for part in (
            "- Valid Until: 2026-10-31",
            "documents dated from 2026-03-01 through 2026-10-31",
            "later documents read %s - Decision C" % third.key,
            "%s - Decision B replaced this decision but never applied" % second.key,
        ):
            self.assertIn(part, first.body_markdown)
        self.assertIn("never applied: %s - Decision C replaces it" % third.key, second.body_markdown)
        self.assertIn(
            "It replaces:\n\n- %s - Decision B: never applied\n"
            "- %s - Decision A: still applies to documents dated up to 2026-10-31" % (second.key, first.key),
            third.body_markdown,
        )
        self.assertEqual(third.former_ids, second | first)
        self.assertEqual(second.former_ids, first)
        with self.assertRefused("can no longer be changed"):
            first.with_user(self.adviser).write({"date_end": "2026-12-31"})

    def test_a_later_replacement_leaves_the_older_decision(self):
        for start in ("2027-01-01", "2027-06-01"):
            with self.subTest(start=start):
                first, second, third = self._create_chain("2026-03-01", "2027-01-01", start)
                self.assertValidUntil(first, "2026-12-31")
                never_applied = start == "2027-01-01"
                self.assertEqual(second.is_never_applied, never_applied)
                self.assertEqual(third.former_ids, second | first if never_applied else second)
                next_decision = third if never_applied else second
                self.assertIn("later documents read %s" % next_decision.key, first.body_markdown)

    def test_a_replacement_before_the_older_start_means_it_never_applied(self):
        first, second, third = self._create_chain("2026-03-01", "2027-01-01", "2026-03-01")
        self.assertValidUntil(first, "2026-02-28")
        self.assertTrue(first.is_never_applied and second.is_never_applied)
        self.assertIn("This decision never applied: %s" % third.key, first.body_markdown)
        self.assertIn("- %s - Decision A: never applied" % first.key, third.body_markdown)
        self.assertNotIn("still applies", third.body_markdown)

    def test_a_last_day_on_the_new_start_day_moves_to_the_day_before(self):
        first, second = self._create_chain("2026-03-01", "2027-01-01")
        self._replace(second, self._create_decided("Decision C", date_start=first.date_end))
        self.assertValidUntil(first, "2026-12-30")

    def test_a_loop_of_replacements_does_not_hang(self):
        first, second = self._create_chain("2026-03-01", "2026-02-01")
        self.env.cr.execute(
            "UPDATE account_decision SET state = 'replaced', replaced_by_id = %s, date_end = '2026-01-01' WHERE id = %s",
            [first.id, second.id],
        )
        self.env.invalidate_all()
        self.assertEqual(first._get_older_decisions(), second | first)
        self.assertIn(first._get_applying_successor(), first | second)
        self.assertLessEqual(first.former_ids, first | second)
        self.assertIn("never applied", first._get_markdown())

    def test_corrections_are_noted_when_the_caller_turns_tracking_off(self):
        first, second = self._create_chain("2026-03-01", "2027-01-01")
        third = self._create_decided("<b>Decision C</b>", date_start="2026-11-01")
        self._post_tracking()
        decisions = first | second
        former_messages = decisions.message_ids
        second.with_context(tracking_disable=True, mail_notrack=True)._replace_with(third)
        self._post_tracking()
        messages = decisions.message_ids - former_messages
        tracked_fields = {
            message.res_id: set(message.sudo().tracking_value_ids.field.mapped("name")) for message in messages
        }
        self.assertEqual(tracked_fields, {first.id: {"date_end"}, second.id: {"state", "replaced_by_id", "date_end"}})
        correction = messages.filtered(lambda message: message.res_id == first.id)
        self.assertIn("&lt;b&gt;Decision C&lt;/b&gt;", correction.body)

    def test_the_whole_chain_is_corrected(self):
        first, second, third, fourth = self._create_chain("2026-01-01", "2026-03-01", "2027-01-01", "2026-02-01")
        for decision in (first, second, third):
            self.assertValidUntil(decision, "2026-01-31")
        self.assertEqual(
            [decision.is_never_applied for decision in (first, second, third)],
            [False, True, True],
        )
        self.assertEqual(fourth.former_ids, third | second | first)
        self.assertIn("later documents read %s" % fourth.key, first.body_markdown)
        self.assertIn("Decision A: still applies to documents dated up to 2026-01-31", fourth.body_markdown)

    def test_a_correction_stops_where_the_last_day_is_earlier(self):
        first, second, _third, fourth = self._create_chain("2026-01-01", "2026-03-01", "2027-01-01", "2026-11-01")
        self.assertValidUntil(first, "2026-02-28")
        self.assertValidUntil(second, "2026-10-31")
        self.assertNotIn(first.key, fourth.body_markdown)

    def test_renaming_the_newest_refreshes_the_whole_chain(self):
        first, _second, third = self._create_chain("2026-03-01", "2027-01-01", "2026-11-01")
        third.with_user(self.adviser).write({"name": "Newest"})
        self.assertIn("read %s - Newest" % third.key, first.body_markdown)

    def test_each_corrected_decision_logs_one_entry(self):
        decisions = [
            self._create_decided("Decision %d" % index, date_start=start)
            for index, start in enumerate(("2026-01-01", "2026-03-01", "2027-01-01", "2026-02-01"))
        ]
        self._replace(decisions[0], decisions[1])
        self._replace(decisions[1], decisions[2])
        self._post_tracking()
        former_messages = [decision.message_ids for decision in decisions]
        self._replace(decisions[2], decisions[3])
        self._post_tracking()
        for index, former_day in ((0, "2026-02-28"), (1, "2026-12-31")):
            with self.subTest(decision=index):
                message = decisions[index].message_ids - former_messages[index]
                self.assertEqual(len(message), 1)
                self.assertIn(decisions[3].display_name, message.body)
                tracking = message.sudo().tracking_value_ids
                self.assertEqual(tracking.field.name, "date_end")
                self.assertEqual(
                    [fields.Date.to_string(day) for day in (tracking.old_value_datetime, tracking.new_value_datetime)],
                    [former_day, "2026-01-31"],
                )

    def test_the_wizard_names_the_decisions_it_corrects(self):
        first, second = self._create_chain("2026-03-01", "2027-01-01")
        for start, corrected in (("2026-11-01", first), ("2027-01-01", first.browse()), ("2027-02-01", first.browse())):
            with self.subTest(start=start):
                action = second.with_user(self.adviser).action_replace()
                Wizard = self.env[action["res_model"]].with_user(self.adviser).with_context(**action["context"])
                wizard_form = Form(Wizard)
                self.assertFalse(self._is_shown(wizard_form, ".//field[@name='corrected_ids']"))
                wizard_form.replacement_id = self._create_decided("Decision C", date_start=start)
                self.assertEqual(self._is_shown(wizard_form, ".//field[@name='corrected_ids']"), bool(corrected))
                self.assertEqual(self._is_shown(wizard_form, ".//field[@name='correction_note']"), bool(corrected))
                wizard = wizard_form.save()
                self.assertEqual(wizard.corrected_ids, corrected)
                if not corrected:
                    self.assertFalse(wizard.correction_note)
                else:
                    self.assertIn(format_date(wizard.env, "2026-10-31"), wizard.correction_note)
        self.assertValidUntil(first, "2026-12-31")
