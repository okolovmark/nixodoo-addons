from odoo.tests.common import TransactionCase, tagged

MODULE = "project_decision_record"
DEVELOPMENT_SECTIONS = (
    "project_ai_driven.menu_project_development_task_records",
    "project_ai_driven.menu_project_development_acceptance",
    "%s.menu_project_development_decisions" % MODULE,
)


@tagged("post_install", "-at_install")
class TestDecisionRecordMenu(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.decisions = cls.env.ref("%s.menu_project_development_decisions" % MODULE)

    def _children(self, menu):
        return self.env["ir.ui.menu"].search([("parent_id", "=", menu.id)])

    def test_decisions_is_the_development_section_after_acceptance(self):
        development = self.env.ref("project_ai_driven.menu_project_development")
        self.assertEqual(
            self._children(development).ids,
            [self.env.ref(name).id for name in DEVELOPMENT_SECTIONS],
        )
        self.assertEqual(self.decisions.name, "Decisions")
        self.assertFalse(self.decisions.action)
        self.assertFalse(self.decisions.group_ids)

    def test_decision_records_sit_under_decisions_for_project_users(self):
        menu = self.env.ref("%s.project_decision_record_menu" % MODULE)
        self.assertEqual(self._children(self.decisions), menu)
        self.assertEqual(
            (menu.name, menu.action, menu.group_ids),
            (
                "Decision Records",
                self.env.ref("%s.project_decision_record_action" % MODULE),
                self.env.ref("project.group_project_user"),
            ),
        )
