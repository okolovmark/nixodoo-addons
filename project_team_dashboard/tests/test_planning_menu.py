from odoo.tests.common import TransactionCase, tagged

MODULE = "project_team_dashboard"
# (menu, action) in the order the Planning dropdown lists them
PLANNING_ITEMS = (
    ("menu_ai_driven_project_backlog", "action_open_backlog_server"),
    ("menu_ai_driven_project_dashboard", "action_team_dashboard"),
)


@tagged("post_install", "-at_install")
class TestPlanningMenu(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.planning = cls.env.ref("%s.menu_project_planning" % MODULE)

    def test_planning_is_a_project_app_menu_without_action_or_groups(self):
        self.assertEqual(
            (self.planning.name, self.planning.parent_id, self.planning.sequence),
            ("Planning", self.env.ref("project.menu_main_pm"), 5),
        )
        self.assertFalse(self.planning.action)
        self.assertFalse(self.planning.groups_id)

    def test_backlog_then_team_dashboard_sit_under_planning(self):
        # without full_list, search() on ir.ui.menu drops the menus the current user cannot see
        children = (
            self.env["ir.ui.menu"]
            .with_context(**{"ir.ui.menu.full_list": True})
            .search([("parent_id", "=", self.planning.id)])
        )
        self.assertEqual(children.ids, [self.env.ref("%s.%s" % (MODULE, menu)).id for menu, _action in PLANNING_ITEMS])
        for menu_name, action_name in PLANNING_ITEMS:
            with self.subTest(menu=menu_name):
                menu = self.env.ref("%s.%s" % (MODULE, menu_name))
                self.assertEqual(menu.action, self.env.ref("%s.%s" % (MODULE, action_name)))
                self.assertFalse(menu.groups_id)
