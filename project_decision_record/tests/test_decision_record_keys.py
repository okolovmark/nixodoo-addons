from odoo.tests.common import tagged

from .common import DecisionRecordCommon


@tagged("post_install", "-at_install")
class TestDecisionRecordKeys(DecisionRecordCommon):
    def test_keys_are_numbered_per_project(self):
        first = self._create_record("First decision", user=self.user_dev)
        second = self._create_record("Second decision", user=self.user_dev)
        elsewhere = self._create_record("Elsewhere", project=self.other_project, user=self.user_dev)
        self.assertEqual((first.key, second.key, elsewhere.key), ("PROJ-ADR-1", "PROJ-ADR-2", "OTHER-ADR-1"))
        self.assertEqual(first.display_name, "PROJ-ADR-1 - First decision")
        found_ids = [record_id for record_id, _name in self.DecisionRecord.name_search("PROJ-ADR-2")]
        self.assertEqual(found_ids, second.ids)

    def test_imported_number_moves_the_sequence_past_it(self):
        imported = self._create_record(user=self.manager, number=77, state="accepted")
        self.assertEqual(imported.key, "PROJ-ADR-77")
        self.assertEqual(self._create_record(user=self.user_dev).key, "PROJ-ADR-78")

    def test_imported_number_below_the_sequence_is_taken_when_free(self):
        self._create_record(user=self.user_dev)
        deleted_draft = self._create_record(user=self.user_dev)
        self._create_record(user=self.user_dev)
        deleted_draft.unlink()
        imported = self._create_record(user=self.manager, number=2)
        self.assertEqual(imported.key, "PROJ-ADR-2")
        self.assertEqual(self._create_record(user=self.user_dev).key, "PROJ-ADR-4")

    def test_manager_imports_records_with_their_numbers(self):
        self.assertFalse(self.DecisionRecord.fields_get(["number"])["number"]["readonly"], "the Import dialog skips it")
        project_id = str(self.project.id)
        result = self.DecisionRecord.with_user(self.manager).load(
            ["name", "project_id/.id", "number"], [["Imported", project_id, "12"], ["Also imported", project_id, "15"]]
        )
        self.assertFalse(result["messages"])
        self.assertEqual(self.DecisionRecord.browse(result["ids"]).mapped("key"), ["PROJ-ADR-12", "PROJ-ADR-15"])

    def test_project_user_import_naming_a_number_refused(self):
        result = self.DecisionRecord.with_user(self.user_dev).load(
            ["name", "project_id/.id", "number"], [["Imported", str(self.project.id), "12"]]
        )
        self.assertFalse(result["ids"])
        self.assertIn("a number of your own", result["messages"][0]["message"])

    def test_project_deleted_takes_its_sequence_along(self):
        record = self._create_record(project=self.other_project)
        sequence = self.other_project.decision_record_sequence_id
        self.assertTrue(sequence)
        record.unlink()
        self.other_project.unlink()
        self.assertFalse(sequence.exists())

    def test_duplicate_number_refused(self):
        self._create_record(user=self.manager, number=77)
        with self.assertRefused("Number 77 is already taken by PROJ-ADR-77"):
            self._create_record(user=self.manager, number=77)
        self._create_record(user=self.manager, number=77, project=self.other_project)

    def test_number_above_zero_only(self):
        for number in (0, -1):
            with self.subTest(number=number), self.assertRefused("numbers start at 1"):
                self._create_record(user=self.manager, number=number)

    def test_project_key_rename_renames_record_keys(self):
        draft = self._create_record()
        replacement = self._create_record("Replacement", state="accepted")
        superseded = self._create_record("Superseded", state="superseded", superseded_by_id=replacement.id)
        self.project.key = "RENAMED"
        self.assertEqual(
            (draft + replacement + superseded).mapped("key"), ["RENAMED-ADR-1", "RENAMED-ADR-2", "RENAMED-ADR-3"]
        )
        self.assertEqual(superseded.display_name, "RENAMED-ADR-3 - Superseded")

    def test_project_without_key_refused(self):
        keyless_project = self.env["project.project"].create({"name": "Keyless Project"})
        with self.assertRefused("The project Keyless Project has no key", "Give the project a key first"):
            self._create_record(project=keyless_project, user=self.user_dev)

    def test_number_and_project_cannot_change(self):
        record = self._create_record(user=self.user_dev)
        with self.assertRefused("The number of a decision record cannot be changed"):
            record.with_user(self.manager).write({"number": 5})
        with self.assertRefused("A decision record stays in its project"):
            record.with_user(self.manager).write({"project_id": self.other_project.id})
        record.with_user(self.user_dev).write({"number": record.number, "project_id": self.project.id})
        self.assertEqual(record.key, "PROJ-ADR-1")
