from odoo.tests.common import TransactionCase, tagged

from ..hooks import MODULE

PROJECT_USER = "project.group_project_user"
SECTIONS = ("menu_project_development_task_records", "menu_project_development_acceptance")
# {section: ((menu, action, groups), ...)} in the order the dropdown lists them
SECTION_ITEMS = {
    "menu_project_development_task_records": (
        ("menu_action_view_checklist_item", "action_view_checklist_item", ()),
        ("menu_action_view_testcase", "action_view_testcase", ()),
        ("mail_message_menu_task_note", "mail_message_action_task_note", (PROJECT_USER,)),
        ("project_pull_request_menu", "project_pull_request_action", ()),
    ),
    "menu_project_development_acceptance": (
        ("project_holdout_scenario_menu", "project_holdout_scenario_action", ()),
        ("project_holdout_result_menu", "project_holdout_result_action", ()),
        ("project_judge_run_menu", "project_judge_run_action", ()),
    ),
}


@tagged("post_install", "-at_install")
class TestDevelopmentMenu(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # without full_list, search() on ir.ui.menu drops the menus the current user cannot see
        cls.Menu = cls.env["ir.ui.menu"].with_context(**{"ir.ui.menu.full_list": True})
        cls.project_app = cls.env.ref("project.menu_main_pm")
        cls.development = cls.env.ref("%s.menu_project_development" % MODULE)

    def _ref(self, name):
        return self.env.ref(name if "." in name else "%s.%s" % (MODULE, name))

    def _children(self, menu):
        return self.Menu.search([("parent_id", "=", menu.id)])

    def test_development_is_a_project_app_menu_without_action_or_groups(self):
        self.assertEqual(
            (self.development.name, self.development.parent_id, self.development.sequence),
            ("Development", self.project_app, 10),
        )
        self.assertFalse(self.development.action)
        self.assertFalse(self.development.groups_id)

    def test_the_sections_head_development_in_order_without_action_or_groups(self):
        sections = self.env["ir.ui.menu"].browse([self._ref(name).id for name in SECTIONS])
        self.assertEqual((self._children(self.development) & sections).ids, sections.ids)
        self.assertEqual(sections.mapped("name"), ["Task records", "Acceptance"])
        for section in sections:
            with self.subTest(section=section.name):
                self.assertFalse(section.action)
                self.assertFalse(section.groups_id)

    def test_each_item_sits_under_its_section_in_order_keeping_its_action_and_groups(self):
        for section_name, items in SECTION_ITEMS.items():
            section = self._ref(section_name)
            with self.subTest(section=section.name):
                self.assertEqual(
                    self._children(section).ids,
                    [self._ref(menu_name).id for menu_name, _action, _groups in items],
                )
            for menu_name, action_name, group_names in items:
                with self.subTest(menu=menu_name):
                    menu = self._ref(menu_name)
                    self.assertEqual(menu.action, self._ref(action_name))
                    self.assertEqual(menu.groups_id.ids, [self.env.ref(name).id for name in group_names])

    def test_no_menu_of_the_module_sits_directly_in_the_project_app(self):
        module_menu_ids = (
            self.env["ir.model.data"].search([("module", "=", MODULE), ("model", "=", "ir.ui.menu")]).mapped("res_id")
        )
        app_menus = self._children(self.project_app)
        self.assertEqual(app_menus.filtered(lambda menu: menu.id in module_menu_ids), self.development)
