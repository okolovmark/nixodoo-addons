from odoo.tests import new_test_user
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
        self.assertFalse(self.planning.group_ids)

    def test_backlog_then_team_dashboard_sit_under_planning(self):
        children = self.env["ir.ui.menu"].search([("parent_id", "=", self.planning.id)])
        self.assertEqual(children.ids, [self.env.ref("%s.%s" % (MODULE, menu)).id for menu, _action in PLANNING_ITEMS])
        for menu_name, action_name in PLANNING_ITEMS:
            with self.subTest(menu=menu_name):
                menu = self.env.ref("%s.%s" % (MODULE, menu_name))
                self.assertEqual(menu.action, self.env.ref("%s.%s" % (MODULE, action_name)))
                self.assertFalse(menu.group_ids)

    def test_a_project_user_without_a_timesheets_right_opens_what_the_menu_shows(self):
        user = new_test_user(self.env, login="planning_no_timesheets", groups="project.group_project_user")
        self.assertFalse(user.has_group("hr_timesheet.group_hr_timesheet_user"))
        dashboard_menu = self.env.ref("%s.menu_ai_driven_project_dashboard" % MODULE)
        self.assertIn(dashboard_menu.id, self.env["ir.ui.menu"].with_user(user)._visible_menu_ids())
        project = self.env["project.project"].create({"name": "Planned Project", "privacy_visibility": "employees"})
        self.env["project.task"].create({"name": "Planned Task", "project_id": project.id, "user_ids": user.ids})
        data = self.env["project.project"].with_user(user).get_team_dashboard_data(project.id)
        self.assertEqual([card["user_id"] for card in data["members"]], user.ids)
