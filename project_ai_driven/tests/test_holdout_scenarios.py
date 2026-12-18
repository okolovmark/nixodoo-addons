from ast import literal_eval
from contextlib import closing
from datetime import datetime

from freezegun import freeze_time
from psycopg2 import IntegrityError

from odoo import Command
from odoo.exceptions import AccessError, UserError
from odoo.modules.neutralize import get_neutralization_queries
from odoo.tests.common import tagged
from odoo.tools import mute_logger

from odoo.addons.base.models.ir_model import MODULE_UNINSTALL_FLAG

from .common import ProjectAiDrivenCommon

MODULE = "project_ai_driven"
HIDDEN_TEXT = "Zebra-holdout"
EARLIER = datetime(2026, 3, 2, 9, 0)
LATER = datetime(2026, 3, 3, 15, 30)
WINDOW = ("2030-03-01", "2030-04-01")
IN_WINDOW = datetime(2030, 3, 15, 12, 0)
BEFORE_WINDOW = datetime(2030, 2, 28, 23, 59, 59)
WINDOW_END = datetime(2030, 4, 1, 0, 0)
LATER_WINDOW = ("2030-05-01", "2030-06-01")
IN_LATER_WINDOW = datetime(2030, 5, 10, 8, 0)
EMPTY_METRIC = {
    "judge_runs": 0,
    "judge_tokens_per_run": None,
    "judge_seconds_per_run": None,
    "round_first_cases": 0,
    "round_first_failed": 0,
    "judge_overturned_per_100": None,
    "judge_cases": 0,
    "holdout_hits": 0,
    "labeled_failures": 0,
    "real_bugs": 0,
    "invented": 0,
    "unlabeled_failures": 0,
    "scenario_precision": None,
    "disputed_cases": 0,
    "disputed_scenarios": 0,
    "blocking_bar_met": False,
    "judged_task_ids": [],
}
RESULT_DECORATIONS = {
    "decoration-danger": "state == 'failed'",
    "decoration-success": "state == 'passed'",
    "decoration-info": "state == 'waiting'",
    "decoration-muted": "state == 'disputed'",
}


class HoldoutCommon(ProjectAiDrivenCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.Scenario = cls.env["project.holdout.scenario"]
        cls.Result = cls.env["project.holdout.result"]
        cls.Testcase = cls.env["project.task.testcase"]
        cls.module = cls.env["ir.module.module"].search([("name", "=", MODULE)])

    @classmethod
    def _new_scenario(cls, **vals):
        return cls.Scenario.create({"name": "Login keeps the session", "task_id": cls.task.id, **vals})

    @classmethod
    def _new_result(cls, scenario, **vals):
        return cls.Result.create({"scenario_id": scenario.id, "task_id": cls.task.id, **vals})

    def _new_case(self, **vals):
        return self.Testcase.create({"name": "Boot test", "task_id": self.task.id, **vals})

    def _new_module(self, name, state):
        # never "installed": ir.module.module caches the installed ones past the rollback
        return self.env["ir.module.module"].create({"name": name, "shortdesc": name, "state": state})

    def _neutralize(self):
        self.env.flush_all()
        for query in get_neutralization_queries([MODULE]):
            self.env.cr.execute(query)
        self.env.invalidate_all()


@tagged("post_install", "-at_install")
class TestHoldoutScenarios(HoldoutCommon):
    def test_neutralization_deletes_every_scenario_and_result(self):
        scenario = self._new_scenario()
        library_scenario = self._new_scenario(kind="library", module_id=self.module.id)
        case = self._new_case(state="failed", is_from_holdout=True)
        self._new_result(scenario, state="failed", testcase_id=case.id)
        self._new_result(library_scenario, state="passed")
        self.env.flush_all()

        for query in get_neutralization_queries([MODULE]):
            self.env.cr.execute(query)
        self.env.invalidate_all()

        for table in ("project_holdout_scenario", "project_holdout_result"):
            self.env.cr.execute("SELECT count(*) FROM %s" % table)
            self.assertEqual(self.env.cr.fetchone()[0], 0, table)
        self.assertRecordValues(case.exists(), [{"state": "failed", "is_from_holdout": True}])

    def test_scenarios_and_results_stay_out_of_the_brief_and_the_chatter(self):
        message_domain = [("model", "=", "project.task"), ("res_id", "=", self.task.id)]
        self._flush_tracking()
        message_count = self.env["mail.message"].search_count(message_domain)

        scenario = self._new_scenario(
            name="%s task scenario" % HIDDEN_TEXT,
            steps_to_execute="<p>%s steps</p>" % HIDDEN_TEXT,
            expected_results="<p>%s expected</p>" % HIDDEN_TEXT,
        )
        self._new_scenario(
            name="%s library scenario" % HIDDEN_TEXT,
            kind="library",
            module_id=self.module.id,
            steps_to_execute="<p>%s library steps</p>" % HIDDEN_TEXT,
        )
        result = self._new_result(scenario, state="failed", comments="<p>%s comments</p>" % HIDDEN_TEXT)
        scenario.write({"expected_results": "<p>%s expected again</p>" % HIDDEN_TEXT, "active": False})
        result.write({"state": "passed", "label": "real_bug"})
        self._flush_tracking()

        self.assertEqual(self.env["mail.message"].search_count(message_domain), message_count)
        self.task.invalidate_recordset(["brief"])
        brief = self.task.brief
        self.assertIn(self.task.name, brief)
        self.assertNotIn(HIDDEN_TEXT, brief)

    def test_a_library_scenario_names_its_module(self):
        with self.assertRefused("A library scenario names its module", "Library without a module"):
            self._new_scenario(name="Library without a module", kind="library")
        scenario = self._new_scenario()
        with self.assertRefused("A library scenario names its module"):
            scenario.write({"kind": "library"})
        scenario.write({"kind": "library", "module_id": self.module.id})
        self.assertRecordValues(scenario, [{"kind": "library", "module_id": self.module.id}])

    def test_a_scenario_has_one_result_per_task(self):
        scenario = self._new_scenario()
        self._new_result(scenario)
        with mute_logger("odoo.sql_db"), self.assertRaises(IntegrityError):
            self._new_result(scenario, state="failed")
        other_task = self.env["project.task"].create({"name": "Other task", "project_id": self.project.id})
        other_result = self.Result.create({"scenario_id": scenario.id, "task_id": other_task.id})
        self.assertEqual(scenario.result_ids.task_id, self.task | other_task)
        self.assertRecordValues(other_result, [{"kind": "task", "module_id": False, "state": "not_run"}])

    def test_a_result_takes_the_kind_and_module_of_its_scenario(self):
        result = self._new_result(self._new_scenario(kind="library", module_id=self.module.id))
        self.assertRecordValues(result, [{"kind": "library", "module_id": self.module.id}])

    def test_the_task_lists_its_archived_scenarios(self):
        scenarios = self._new_scenario(name="Active") | self._new_scenario(name="Archived", active=False)
        self.env.invalidate_all()
        self.assertEqual(self.task.holdout_scenario_ids, scenarios)

    def test_a_result_is_stamped_on_passed_failed_and_disputed(self):
        for state in ("passed", "failed", "disputed"):
            with self.subTest(state=state), freeze_time(EARLIER):
                result = self.Result.with_user(self.user_dev).create(
                    {"scenario_id": self._new_scenario(name=state).id, "task_id": self.task.id, "state": state}
                )
                self.assertRecordValues(result, [{"verified_by_id": self.user_dev.id, "verified_on": EARLIER}])

    def test_a_result_waiting_or_not_run_is_not_stamped(self):
        waiting_result = self._new_result(self._new_scenario(name="Waiting"), state="waiting")
        not_run_result = self._new_result(self._new_scenario(name="Not run"))
        self.assertRecordValues(
            waiting_result | not_run_result,
            [{"verified_by_id": False, "verified_on": False}, {"verified_by_id": False, "verified_on": False}],
        )
        with freeze_time(LATER):
            waiting_result.with_user(self.user_dev).write({"state": "failed"})
        stamp = {"verified_by_id": self.user_dev.id, "verified_on": LATER}
        self.assertRecordValues(waiting_result, [stamp])
        waiting_result.with_user(self.user_lead).write({"state": "waiting"})
        self.assertRecordValues(waiting_result, [stamp])

    def test_a_task_copy_takes_no_scenario_and_no_result(self):
        self._new_result(self._new_scenario())
        task_copy = self.task.copy()
        self.assertFalse(task_copy.holdout_scenario_ids)
        self.assertFalse(task_copy.holdout_result_ids)

    def test_neutralization_runs_on_a_database_without_the_holdout_tables(self):
        self.env.flush_all()
        with closing(self.env.cr.savepoint(flush=False)):
            self.env.cr.execute("DROP TABLE project_holdout_result, project_holdout_scenario")
            for query in get_neutralization_queries([MODULE]):
                self.env.cr.execute(query)
        self.env.cr.execute("SELECT to_regclass('project_holdout_result'), to_regclass('project_holdout_scenario')")
        self.assertTrue(all(self.env.cr.fetchone()), "the savepoint gives the tables back")

    def test_neutralization_deletes_the_attachments_of_scenarios_and_results(self):
        scenario = self._new_scenario()
        result = self._new_result(scenario)
        attachments = self.env["ir.attachment"].create(
            [
                {"name": "scenario.png", "raw": b"scenario", "res_model": scenario._name, "res_id": scenario.id},
                {"name": "result.png", "raw": b"result", "res_model": result._name, "res_id": result.id},
                {"name": "task.png", "raw": b"task", "res_model": "project.task", "res_id": self.task.id},
            ]
        )
        self._neutralize()
        self.assertEqual(attachments.exists(), attachments[2])

    def test_back_to_not_run_clears_the_stamp_and_keeps_the_label(self):
        result = self._new_result(self._new_scenario(), state="failed", label="invented")
        self.assertTrue(result.verified_on)
        result.with_user(self.user_dev).write({"state": "not_run"})
        self.assertRecordValues(
            result, [{"state": "not_run", "verified_by_id": False, "verified_on": False, "label": "invented"}]
        )

    def test_a_result_created_not_run_takes_no_verification(self):
        result = self._new_result(
            self._new_scenario(), state="not_run", verified_by_id=self.user_dev.id, verified_on=EARLIER
        )
        self.assertRecordValues(result, [{"state": "not_run", "verified_by_id": False, "verified_on": False}])

    def test_a_label_written_alone_leaves_the_stamp(self):
        with freeze_time(EARLIER):
            result = self.Result.with_user(self.user_dev).create(
                {"scenario_id": self._new_scenario().id, "task_id": self.task.id, "state": "failed"}
            )
        with freeze_time(LATER):
            result.with_user(self.user_lead).write({"label": "real_bug"})
        self.assertRecordValues(
            result, [{"label": "real_bug", "verified_by_id": self.user_dev.id, "verified_on": EARLIER}]
        )

    def test_a_write_of_failed_stamps_every_result(self):
        results = self._new_result(self._new_scenario(name="Not run")) | self._new_result(
            self._new_scenario(name="Waiting"), state="waiting"
        )
        with freeze_time(LATER):
            results.with_user(self.user_dev).write({"state": "failed"})
        stamp = {"verified_by_id": self.user_dev.id, "verified_on": LATER}
        self.assertRecordValues(results, [stamp, stamp])

    def test_a_scenario_names_only_an_installed_module(self):
        absent_module = self._new_module("project_ai_driven_holdout_absent", "uninstalled")
        with self.assertRefused("Only an installed module", absent_module.name):
            self._new_scenario(kind="library", module_id=absent_module.id)
        scenario = self._new_scenario(kind="library", module_id=self.module.id)
        with self.assertRefused("Only an installed module", absent_module.name):
            scenario.write({"module_id": absent_module.id})
        with self.assertRefused("A library scenario names its module"):
            scenario.write({"module_id": False})
        self.assertEqual(scenario.module_id, self.module)

    def test_a_module_uninstalled_later_keeps_its_library_and_is_not_deleted_under_it(self):
        module = self._new_module("project_ai_driven_holdout_upgrading", "to upgrade")
        scenario = self._new_scenario(kind="library", module_id=module.id)
        module.write({"state": "uninstalled"})
        scenario.write({"name": "Renamed", "module_id": module.id, "active": False})
        with self.assertRaises(UserError) as refusal:
            module.unlink()
        self.assertIn("Holdout scenarios name these modules", refusal.exception.args[0])
        self.assertIn(module.name, refusal.exception.args[0])
        # a client can send the uninstall flag with its call: it skips no guard
        with self.assertRaises(UserError) as refusal:
            module.with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        self.assertIn("Holdout scenarios name these modules", refusal.exception.args[0])
        self.assertRecordValues(scenario.exists(), [{"name": "Renamed", "module_id": module.id}])
        other_module = self._new_module("project_ai_driven_holdout_unused", "uninstalled")
        other_module.unlink()
        self.assertFalse(other_module.exists())

    def test_a_module_is_deleted_once_the_holdout_tables_are_dropped(self):
        module = self._new_module("project_ai_driven_holdout_dropped", "uninstalled")
        self.env.flush_all()
        with closing(self.env.cr.savepoint(flush=False)):
            self.env.cr.execute("DROP TABLE project_holdout_result, project_holdout_scenario")
            module.unlink()
            self.assertFalse(module.exists())

    def test_the_test_case_of_a_result_belongs_to_its_task(self):
        other_task = self.env["project.task"].create({"name": "Other task", "project_id": self.project.id})
        other_case = self.Testcase.create({"name": "Elsewhere", "task_id": other_task.id})
        with self.assertRefused("belongs to the task the scenario ran on", "Login keeps the session"):
            self._new_result(self._new_scenario(), testcase_id=other_case.id)
        result = self._new_result(self._new_scenario(), testcase_id=self._new_case().id)
        with self.assertRefused("belongs to the task the scenario ran on"):
            result.write({"task_id": other_task.id})
        result.write({"task_id": other_task.id, "testcase_id": other_case.id})
        self.assertEqual(result.testcase_id, other_case)

    def test_a_case_a_result_names_stays_on_the_task_of_that_result(self):
        other_task = self.env["project.task"].create({"name": "Other task", "project_id": self.project.id})
        case = self._new_case()
        self._new_result(self._new_scenario(), testcase_id=case.id)
        free_case = self._new_case(name="Named by no result")
        with self.assertRefused("stays on the task the scenario ran on", case.name):
            case.with_user(self.user_dev).write({"task_id": other_task.id})
        free_case.with_user(self.user_dev).write({"task_id": other_task.id})
        self.assertRecordValues(case | free_case, [{"task_id": self.task.id}, {"task_id": other_task.id}])

    def test_scenarios_and_results_written_through_the_task_post_nothing_on_it(self):
        result = self._new_result(self._new_scenario(), state="failed")
        message_domain = [("model", "=", "project.task"), ("res_id", "=", self.task.id)]
        self._flush_tracking()
        message_count = self.env["mail.message"].search_count(message_domain)
        self.task.with_user(self.user_dev).write(
            {
                "holdout_scenario_ids": [Command.create({"name": "Added through the task"})],
                "holdout_result_ids": [Command.update(result.id, {"label": "real_bug"})],
            }
        )
        self._flush_tracking()
        self.assertEqual(self.env["mail.message"].search_count(message_domain), message_count)
        self.assertEqual(result.label, "real_bug")
        self.assertIn("Added through the task", self.task.holdout_scenario_ids.mapped("name"))


@tagged("post_install", "-at_install")
class TestHoldoutAccess(HoldoutCommon):
    """A global rule hides one task from everyone, whichever modules' task rules are installed."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env["ir.rule"].create(
            {
                "name": "Hide the hidden task",
                "model_id": cls.env["ir.model"]._get_id("project.task"),
                "domain_force": "[('name', '!=', 'Hidden Task')]",
            },
        )
        cls.hidden_task = cls.env["project.task"].create({"name": "Hidden Task", "project_id": cls.project.id})
        cls.hidden_scenario = cls.Scenario.create({"name": "Hidden scenario", "task_id": cls.hidden_task.id})
        cls.hidden_result = cls.Result.create({"scenario_id": cls.hidden_scenario.id, "task_id": cls.hidden_task.id})
        cls.visible_scenario = cls._new_scenario(name="Visible scenario")
        cls.visible_result = cls._new_result(cls.visible_scenario)

    def test_scenarios_and_results_of_a_task_the_user_cannot_read_are_not_found_or_read(self):
        domain = [("task_id", "in", (self.task | self.hidden_task).ids)]
        with self.assertRaises(AccessError):
            self.hidden_task.with_user(self.user_dev).read(["name"])
        for visible_record, hidden_record in (
            (self.visible_scenario, self.hidden_scenario),
            (self.visible_result, self.hidden_result),
        ):
            with self.subTest(model=visible_record._name):
                self.assertEqual(visible_record.with_user(self.user_dev).search(domain), visible_record)
                with self.assertRaises(AccessError):
                    hidden_record.with_user(self.user_dev).read(["task_id"])

    def test_scenarios_and_results_of_a_task_the_user_cannot_read_are_not_created_written_or_deleted(self):
        for visible_record, hidden_record, created_values, written_values in (
            (self.visible_scenario, self.hidden_scenario, {"name": "Created hidden"}, {"name": "Renamed"}),
            (self.visible_result, self.hidden_result, {"scenario_id": self.visible_scenario.id}, {"state": "failed"}),
        ):
            with self.subTest(model=visible_record._name):
                with self.assertRaises(AccessError):
                    self.env[visible_record._name].with_user(self.user_dev).create(
                        {"task_id": self.hidden_task.id, **created_values}
                    )
                with self.assertRaises(AccessError):
                    hidden_record.with_user(self.user_dev).write(written_values)
                with self.assertRaises(AccessError):
                    visible_record.with_user(self.user_dev).write({"task_id": self.hidden_task.id})
                with self.assertRaises(AccessError):
                    hidden_record.with_user(self.user_dev).unlink()
                self.assertTrue(hidden_record.exists())

    def test_a_scenario_with_results_the_user_cannot_delete_is_archived_not_deleted(self):
        library_scenario = self._new_scenario(
            name="Library of the visible bug task", kind="library", module_id=self.module.id
        )
        own_result = self._new_result(library_scenario)
        hidden_result = self.Result.create({"scenario_id": library_scenario.id, "task_id": self.hidden_task.id})
        scenario_as_dev = library_scenario.with_user(self.user_dev)
        # a cold cache: the cache is shared across users, and a result_ids read as the user holds only what it sees
        self.env.invalidate_all()
        with self.assertRaisesRegex(
            AccessError, "Holdout scenarios with results .* Scenarios: Library of the visible bug task$"
        ):
            scenario_as_dev.unlink()
        self.assertTrue(library_scenario.exists())
        self.assertEqual((own_result | hidden_result).exists(), own_result | hidden_result)
        with self.assertRaisesRegex(AccessError, "Holdout scenarios with results"):
            scenario_as_dev.with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        scenario_as_dev.write({"active": False})
        self.assertFalse(library_scenario.active)
        # a warm cache: the user's read of the results holds only the ones it sees
        self.assertEqual(scenario_as_dev.result_ids, own_result)
        with self.assertRaisesRegex(
            AccessError, "Holdout scenarios with results .* Scenarios: Library of the visible bug task$"
        ):
            scenario_as_dev.unlink()
        library_scenario.unlink()
        self.assertFalse(library_scenario.exists())
        self.assertFalse((own_result | hidden_result).exists())

    def test_a_scenario_whose_results_the_user_can_delete_goes_with_them(self):
        self.visible_scenario.with_user(self.user_dev).unlink()
        self.assertFalse(self.visible_scenario.exists())
        self.assertFalse(self.visible_result.exists())
        other_task = self.env["project.task"].create({"name": "Other Task", "project_id": self.project.id})
        library_scenario = self._new_scenario(name="Library of the task", kind="library", module_id=self.module.id)
        other_result = self.Result.create({"scenario_id": library_scenario.id, "task_id": other_task.id})
        self.env.invalidate_all()
        library_scenario.with_user(self.user_dev).unlink()
        self.assertFalse(library_scenario.exists())
        self.assertFalse(other_result.exists())

    def test_a_user_who_cannot_delete_a_task_or_scenario_learns_nothing_of_its_scenarios(self):
        for record in (self.hidden_task, self.hidden_scenario):
            with self.subTest(model=record._name):
                self.env.invalidate_all()
                with self.assertRaises(AccessError) as caught:
                    record.with_user(self.user_dev).unlink()
                self.assertNotIn(self.hidden_scenario.name, str(caught.exception))
                self.assertNotIn("archive", str(caught.exception))

    def test_a_bug_task_whose_library_scenario_ran_on_a_task_the_user_cannot_read_is_not_deleted(self):
        bug_task = self.env["project.task"].create({"name": "Bug Task", "project_id": self.project.id})
        library_scenario = self.Scenario.create(
            {"name": "Library of the bug task", "task_id": bug_task.id, "kind": "library", "module_id": self.module.id}
        )
        hidden_result = self.Result.create({"scenario_id": library_scenario.id, "task_id": self.hidden_task.id})
        # archived, it still goes with its task
        library_scenario.active = False
        self.env.invalidate_all()
        with self.assertRaisesRegex(AccessError, "Tasks whose holdout scenarios"):
            bug_task.with_user(self.user_dev).with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        with self.assertRaisesRegex(AccessError, "Tasks whose holdout scenarios .* Tasks: .*Bug Task$"):
            bug_task.with_user(self.user_dev).unlink()
        self.assertTrue(bug_task.exists())
        self.assertTrue(library_scenario.exists())
        self.assertTrue(hidden_result.exists())
        hidden_result.unlink()
        bug_task.with_user(self.user_dev).unlink()
        self.assertFalse(bug_task.exists())
        self.assertFalse(library_scenario.exists())

    def test_a_result_names_only_a_scenario_its_writer_can_read(self):
        Result = self.Result.with_user(self.user_dev)
        with self.assertRaises(AccessError):
            Result.create({"scenario_id": self.hidden_scenario.id, "task_id": self.task.id})
        with self.assertRaises(AccessError):
            Result.with_context(default_scenario_id=self.hidden_scenario.id).create({"task_id": self.task.id})
        with self.assertRaises(AccessError):
            self.visible_result.with_user(self.user_dev).write({"scenario_id": self.hidden_scenario.id})
        other_scenario = self._new_scenario(name="Another visible scenario")
        self.visible_result.with_user(self.user_dev).write({"scenario_id": other_scenario.id})
        self.assertEqual(self.visible_result.scenario_id, other_scenario)

    def test_a_refused_result_names_no_scenario_its_writer_cannot_read(self):
        case_elsewhere = self.Testcase.create({"name": "Elsewhere", "task_id": self.hidden_task.id})
        Result = self.Result.with_user(self.user_dev)
        for label, refused in (
            (
                "create",
                lambda: Result.create(
                    {"scenario_id": self.hidden_scenario.id, "task_id": self.task.id, "testcase_id": case_elsewhere.id}
                ),
            ),
            (
                "create with a default",
                lambda: Result.with_context(default_scenario_id=self.hidden_scenario.id).create(
                    {"task_id": self.task.id, "testcase_id": case_elsewhere.id}
                ),
            ),
            (
                "write",
                lambda: self.visible_result.with_user(self.user_dev).write(
                    {"scenario_id": self.hidden_scenario.id, "testcase_id": case_elsewhere.id}
                ),
            ),
        ):
            with self.subTest(label), self.assertRaises(AccessError) as caught:
                refused()
            self.assertNotIn(self.hidden_scenario.name, str(caught.exception))

    def test_a_result_of_a_scenario_its_writer_cannot_read_is_written_if_it_stays_on_it(self):
        library_scenario = self.Scenario.create(
            {
                "name": "Library of the hidden bug task",
                "task_id": self.hidden_task.id,
                "kind": "library",
                "module_id": self.module.id,
            }
        )
        result = self._new_result(library_scenario, state="failed")
        result.with_user(self.user_dev).write({"label": "real_bug", "scenario_id": library_scenario.id})
        self.assertEqual(result.label, "real_bug")

    def test_the_result_of_a_library_scenario_is_named_for_a_reader_of_its_task_only(self):
        library_scenario = self.Scenario.create(
            {
                "name": "Library of the hidden bug task",
                "task_id": self.hidden_task.id,
                "kind": "library",
                "module_id": self.module.id,
            }
        )
        result = self._new_result(library_scenario)
        self.env.invalidate_all()
        with self.assertRaises(AccessError):
            library_scenario.with_user(self.user_dev).read(["name"])
        result_as_dev = result.with_user(self.user_dev)
        self.assertEqual(
            result_as_dev.read(["display_name"]), [{"id": result.id, "display_name": library_scenario.name}]
        )
        self.env.invalidate_all()
        self.assertEqual(result_as_dev.display_name, library_scenario.name)

    def test_a_result_is_not_named_for_a_user_who_cannot_read_it(self):
        internal_user = self._create_user("Internal Only", "project_ai_driven_internal", "internal@example.com")
        portal_user = (
            self.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                {
                    "name": "Portal Only",
                    "login": "project_ai_driven_portal",
                    "groups_id": [Command.set(self.env.ref("base.group_portal").ids)],
                }
            )
        )
        for user, result in (
            (self.user_dev, self.hidden_result),
            (internal_user, self.visible_result),
            (portal_user, self.visible_result),
        ):
            with self.subTest(user=user.name):
                # the cache is shared across users: a cached scenario_id skips the access check
                self.env.invalidate_all()
                with self.assertRaises(AccessError):
                    result.with_user(user).display_name  # noqa: B018

    def test_scenarios_and_results_need_project_user(self):
        internal_user = self._create_user("Internal Only", "project_ai_driven_internal", "internal@example.com")
        for model_name in ("project.holdout.scenario", "project.holdout.result", "project.judge.run"):
            with self.subTest(model=model_name), self.assertRaises(AccessError):
                self.env[model_name].with_user(internal_user).search_count([])


@tagged("post_install", "-at_install")
class TestHoldoutTestCases(HoldoutCommon):
    def test_a_case_takes_disputed_and_judge_and_disputed_is_stamped(self):
        states = [state for state, _label in self.Testcase._fields["state"].selection]
        self.assertEqual(states[-2:], ["disputed", "not_applicable"])
        kinds = [kind for kind, _label in self.Testcase._fields["verification_kind"].selection]
        self.assertEqual(kinds[0], "judge")
        with freeze_time(EARLIER):
            case = self.Testcase.with_user(self.user_dev).create(
                {
                    "name": "Contradicts the summary",
                    "task_id": self.task.id,
                    "state": "disputed",
                    "verification_kind": "judge",
                }
            )
        self.assertRecordValues(
            case,
            [
                {
                    "state": "disputed",
                    "verification_kind": "judge",
                    "verified_by_id": self.user_dev.id,
                    "verified_on": EARLIER,
                }
            ],
        )
        case.write({"state": "not_run"})
        with freeze_time(LATER):
            case.with_user(self.user_lead).write({"state": "disputed"})
        self.assertRecordValues(case, [{"verified_by_id": self.user_lead.id, "verified_on": LATER}])

    def test_completion_leaves_disputed_cases_out(self):
        for state in ("passed", "failed", "disputed"):
            self._new_case(name=state, state=state)
        self.assertEqual(self.task.testcase_completion, 50)
        self.assertIn("50.0% Done", self.task.testcase_completion_xml)

    def test_a_task_copy_does_not_carry_from_holdout(self):
        case = self._new_case(name="From a scenario", state="failed", is_from_holdout=True)
        task_copy = self.task.copy()
        self.assertRecordValues(
            task_copy.testcase_ids, [{"name": "From a scenario", "state": "failed", "is_from_holdout": False}]
        )
        self.assertTrue(case.is_from_holdout)


@tagged("post_install", "-at_install")
class TestHoldoutViews(HoldoutCommon):
    def test_the_task_form_shows_the_holdout_page_after_the_test_cases(self):
        form_arch = self.env.ref("project.view_task_form2")._get_combined_arch()
        (testcase_page,) = form_arch.xpath("//page[field[@name='testcase_ids']]")
        (holdout_page,) = form_arch.xpath("//page[@name='holdout_scenarios']")
        self.assertIs(testcase_page.getnext(), holdout_page)
        self.assertEqual(holdout_page.get("groups"), testcase_page.get("groups"))
        self.assertEqual(holdout_page.get("invisible"), testcase_page.get("invisible"))
        self.assertEqual(
            holdout_page.xpath("./field[@name='holdout_scenario_ids']/list/field/@name"),
            ["name", "kind", "module_id", "active"],
        )
        (result_list,) = holdout_page.xpath("./field[@name='holdout_result_ids']/list")
        self.assertEqual(
            result_list.xpath("./field/@name"), ["scenario_id", "state", "label", "testcase_id", "verified_on"]
        )
        (state_column,) = result_list.xpath("./field[@name='state']")
        self.assertEqual({key: state_column.get(key) for key in RESULT_DECORATIONS}, RESULT_DECORATIONS)

    def test_from_holdout_shows_on_the_case_forms_and_as_an_optional_column(self):
        task_form_arch = self.env.ref("project.view_task_form2")._get_combined_arch()
        case_forms = {
            "task form": task_form_arch.xpath("//field[@name='testcase_ids']/form")[0],
            "menu": self.env.ref("%s.project_task_testcase_view_form" % MODULE)._get_combined_arch(),
        }
        for view_name, case_form in case_forms.items():
            with self.subTest(view=view_name):
                self.assertEqual(len(case_form.xpath(".//field[@name='is_from_holdout']")), 1)
        case_lists = {
            "task form": task_form_arch.xpath("//field[@name='testcase_ids']/list")[0],
            "menu": self.env.ref("%s.testcase_list_view" % MODULE)._get_combined_arch(),
        }
        for view_name, case_list in case_lists.items():
            with self.subTest(view=view_name):
                (column,) = case_list.xpath("./field[@name='is_from_holdout']")
                self.assertEqual(column.get("optional"), "hide")

    def test_the_menus_sit_under_acceptance_and_results_open_on_failures_not_labelled(self):
        acceptance_menu = self.env.ref("%s.menu_project_development_acceptance" % MODULE)
        for menu_name, model_name in (
            ("project_holdout_scenario_menu", "project.holdout.scenario"),
            ("project_holdout_result_menu", "project.holdout.result"),
            ("project_judge_run_menu", "project.judge.run"),
        ):
            with self.subTest(menu=menu_name):
                menu = self.env.ref("%s.%s" % (MODULE, menu_name))
                self.assertEqual(menu.parent_id, acceptance_menu)
                self.assertEqual(menu.action.res_model, model_name)

        action = self.env.ref("%s.project_holdout_result_action" % MODULE)
        self.assertEqual(literal_eval(action.context)["search_default_unlabeled_failures"], 1)
        search_arch = self.env.ref("%s.project_holdout_result_view_search" % MODULE)._get_combined_arch()
        domain = literal_eval(search_arch.xpath("//filter[@name='unlabeled_failures']")[0].get("domain"))
        unlabeled_failure = self._new_result(self._new_scenario(name="Unlabelled"), state="failed")
        self._new_result(self._new_scenario(name="Labelled"), state="failed", label="real_bug")
        self._new_result(self._new_scenario(name="Passed"), state="passed")
        self.assertEqual(self.Result.search(domain + [("task_id", "=", self.task.id)]), unlabeled_failure)


@tagged("post_install", "-at_install")
class TestAcceptanceMetric(HoldoutCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.JudgeRun = cls.env["project.judge.run"]
        cls.other_task = cls.env["project.task"].create({"name": "Other task", "project_id": cls.project.id})
        cls.outside_task = cls.env["project.task"].create({"name": "Outside task", "project_id": cls.project.id})

    def _set_create_date(self, records, create_date):
        self.env.flush_all()
        self.env.cr.execute(
            "UPDATE %s SET create_date = %%s WHERE id IN %%s" % records._table, (create_date, tuple(records.ids))
        )
        records.invalidate_recordset(["create_date"])

    def _new_run(self, create_date, tasks, **vals):
        run = self.JudgeRun.create({"task_ids": [Command.set(tasks.ids)], **vals})
        self._set_create_date(run, create_date)
        return run

    def _new_judged_result(self, verified_on, **vals):
        return self._new_result(self._new_scenario(name="Judged scenario"), verified_on=verified_on, **vals)

    def _new_failures(self, labels, verified_on):
        for label in labels:
            self._new_judged_result(verified_on, state="failed", label=label)

    def test_the_metric_aggregates_the_rows_of_the_window(self):
        both_tasks = self.task | self.other_task
        first_run = self._new_run(
            IN_WINDOW, both_tasks, is_round_first=True, passed=3, failed=1, tokens=1000, duration_seconds=60
        )
        self._new_run(
            IN_WINDOW,
            self.task,
            is_round_first=True,
            passed=2,
            failed=2,
            waiting=1,
            disputed=1,
            tokens=2000,
            duration_seconds=90,
        )
        self._new_run(IN_WINDOW, self.task, passed=5, failed=4, tokens=6000, duration_seconds=150)
        for create_date in (BEFORE_WINDOW, WINDOW_END):
            self._new_run(create_date, self.outside_task, is_round_first=True, failed=9, tokens=9, duration_seconds=9)
        self.other_task.active = False

        for verified_on in (IN_WINDOW, BEFORE_WINDOW, WINDOW_END):
            self._new_case(state="passed", verification_kind="judge", verified_on=verified_on)
        self._new_case(state="passed", verification_kind="manual", verified_on=IN_WINDOW)
        for verified_on in (IN_WINDOW, WINDOW_END):
            self._new_case(state="disputed", verification_kind="judge", verified_on=verified_on)
        for create_date, is_from_holdout in ((IN_WINDOW, True), (BEFORE_WINDOW, True), (IN_WINDOW, False)):
            self._set_create_date(self._new_case(is_from_holdout=is_from_holdout), create_date)

        self._new_failures(["real_bug", "real_bug", "invented", False], IN_WINDOW)
        self._new_failures(["real_bug", "invented"], BEFORE_WINDOW)
        self._new_failures(["real_bug"], WINDOW_END)
        self._new_judged_result(IN_WINDOW, state="passed", label="real_bug")
        for verified_on in (IN_WINDOW, BEFORE_WINDOW):
            self._new_judged_result(verified_on, state="disputed")

        self.assertEqual(first_run.cases, 4)
        self.assertEqual(
            self.JudgeRun.get_acceptance_metric(*WINDOW),
            {
                "judge_runs": 3,
                "judge_tokens_per_run": 3000.0,
                "judge_seconds_per_run": 100.0,
                "round_first_cases": 10,
                "round_first_failed": 3,
                "judge_overturned_per_100": 30.0,
                "judge_cases": 2,
                "holdout_hits": 1,
                "labeled_failures": 3,
                "real_bugs": 2,
                "invented": 1,
                "unlabeled_failures": 1,
                "scenario_precision": 2 / 3,
                "disputed_cases": 1,
                "disputed_scenarios": 1,
                "blocking_bar_met": False,
                "judged_task_ids": sorted(both_tasks.ids),
            },
        )

    def test_an_empty_window_gives_zeros_and_no_ratio(self):
        self._new_run(IN_WINDOW, self.task, is_round_first=True, passed=1, tokens=10, duration_seconds=10)
        self._new_failures(["real_bug"], IN_WINDOW)
        self.assertEqual(self.JudgeRun.get_acceptance_metric(*LATER_WINDOW), EMPTY_METRIC)

    def test_ratios_of_nothing_are_none(self):
        self._new_run(IN_WINDOW, self.task, waiting=2)
        self._new_failures([False], IN_WINDOW)
        metric = self.JudgeRun.get_acceptance_metric(*WINDOW)
        self.assertEqual(
            {key: metric[key] for key in ("judge_runs", "round_first_cases", "labeled_failures", "unlabeled_failures")},
            {"judge_runs": 1, "round_first_cases": 0, "labeled_failures": 0, "unlabeled_failures": 1},
        )
        self.assertIsNone(metric["judge_overturned_per_100"])
        self.assertIsNone(metric["scenario_precision"])
        self.assertEqual(metric["judge_tokens_per_run"], 0.0)

    def test_the_blocking_bar_needs_ten_labels_two_thirds_of_them_real_bugs(self):
        def bar(window):
            metric = self.JudgeRun.get_acceptance_metric(*window)
            return metric["labeled_failures"], metric["real_bugs"], metric["blocking_bar_met"]

        self._new_failures(["real_bug"] * 9, IN_WINDOW)
        self.assertEqual(bar(WINDOW), (9, 9, False))
        self._new_failures(["invented"], IN_WINDOW)
        self.assertEqual(bar(WINDOW), (10, 9, True))
        self._new_failures(["real_bug"] * 6 + ["invented"] * 4, IN_LATER_WINDOW)
        self.assertEqual(bar(LATER_WINDOW), (10, 6, False))

    def test_the_metric_needs_a_reader_of_judge_runs(self):
        internal_user = self._create_user("Internal Only", "project_ai_driven_internal", "internal@example.com")
        with self.assertRaises(AccessError):
            self.JudgeRun.with_user(internal_user).get_acceptance_metric(*WINDOW)
        metric = self.JudgeRun.with_user(self.user_dev).get_acceptance_metric(*WINDOW)
        self.assertEqual(metric, EMPTY_METRIC)

    def test_the_blocking_bar_at_twelve_labels_is_eight_real_bugs(self):
        self._new_failures(["real_bug"] * 8 + ["invented"] * 4, IN_WINDOW)
        self._new_failures(["real_bug"] * 7 + ["invented"] * 5, IN_LATER_WINDOW)
        for window, real_bugs, is_bar_met in ((WINDOW, 8, True), (LATER_WINDOW, 7, False)):
            with self.subTest(real_bugs=real_bugs):
                metric = self.JudgeRun.get_acceptance_metric(*window)
                self.assertEqual(
                    (metric["labeled_failures"], metric["real_bugs"], metric["blocking_bar_met"]),
                    (12, real_bugs, is_bar_met),
                )

    def test_the_metric_counts_the_rows_of_a_task_the_caller_cannot_read(self):
        self.env["ir.rule"].create(
            {
                "name": "Hide the hidden task",
                "model_id": self.env["ir.model"]._get_id("project.task"),
                "domain_force": "[('name', '!=', 'Hidden Task')]",
            },
        )
        hidden_task = self.env["project.task"].create({"name": "Hidden Task", "project_id": self.project.id})
        self._new_run(IN_WINDOW, hidden_task, is_round_first=True, failed=2, tokens=40, duration_seconds=8)
        self.Testcase.create(
            {
                "name": "Judged hidden case",
                "task_id": hidden_task.id,
                "state": "disputed",
                "verification_kind": "judge",
                "verified_on": IN_WINDOW,
            }
        )
        hidden_scenario = self.Scenario.create({"name": "Hidden scenario", "task_id": hidden_task.id})
        self.Result.create(
            {
                "scenario_id": hidden_scenario.id,
                "task_id": hidden_task.id,
                "state": "failed",
                "label": "real_bug",
                "verified_on": IN_WINDOW,
            }
        )
        with self.assertRaises(AccessError):
            hidden_task.with_user(self.user_dev).read(["name"])

        metric = self.JudgeRun.with_user(self.user_dev).get_acceptance_metric(*WINDOW)
        self.assertEqual(
            {key: metric[key] for key in ("judge_runs", "round_first_failed", "judge_cases", "disputed_cases")},
            {"judge_runs": 1, "round_first_failed": 2, "judge_cases": 1, "disputed_cases": 1},
        )
        self.assertEqual((metric["labeled_failures"], metric["real_bugs"]), (1, 1))
        self.assertEqual(metric["judged_task_ids"], hidden_task.ids)

    def test_the_metric_needs_both_ends_of_its_window(self):
        for date_from, date_to in ((False, WINDOW[1]), (WINDOW[0], None), ("", "")):
            with self.subTest(date_from=date_from, date_to=date_to), self.assertRaises(UserError):
                self.JudgeRun.get_acceptance_metric(date_from, date_to)

    def test_the_cases_of_a_judge_run_follow_a_write(self):
        run = self.JudgeRun.create({"passed": 2, "failed": 1})
        self.assertEqual(run.cases, 3)
        run.write({"failed": 4, "not_run": 1, "disputed": 2})
        self.env.flush_all()
        run.invalidate_recordset(["cases"])
        self.assertEqual(run.cases, 9)
