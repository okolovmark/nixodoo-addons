from odoo import Command

from odoo.addons.project_ai_driven.tests.common import ProjectAiDrivenCommon

DIFF_NOTE_START = "<pre>"


class DecisionRecordCommon(ProjectAiDrivenCommon):
    """Records are created in the tests only: the sequence of a project numbers outside the
    savepoint of a test, so a record of setUpClass would shift the numbers of every test.
    """

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # Under test_enable a project gets no key of its own.
        cls.project.key = "PROJ"
        cls.other_project = cls.env["project.project"].create(
            {"name": "Other Project", "key": "OTHER", "type_ids": [Command.clear()]}
        )
        cls.manager = cls._create_user(
            "Decision Manager",
            "project_decision_record_manager",
            "decision.manager@example.com",
            extra_group="project.group_project_manager",
        )
        cls.DecisionRecord = cls.env["project.decision.record"]

    @classmethod
    def _create_record(cls, name="Decision", project=None, user=None, **values):
        DecisionRecord = cls.DecisionRecord.with_user(user) if user else cls.DecisionRecord
        return DecisionRecord.create({"name": name, "project_id": (project or cls.project).id, **values})

    def _get_body_notes(self, record):
        note_subtype = self.env.ref("mail.mt_note")
        return record.message_ids.filtered(
            lambda message: message.subtype_id == note_subtype and DIFF_NOTE_START in message.body
        )
