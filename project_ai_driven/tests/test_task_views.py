from lxml import etree

from odoo.tests.common import TransactionCase, tagged
from odoo.tools.template_inheritance import apply_inheritance_specs

from ..hooks import MODULE
from .common import ProjectAiDrivenCommon

VIEW_TAGS = ("form", "list", "kanban", "calendar")
# the title's star is a priority_switch in Odoo 19
STARS = "//field[@name='priority'][@widget='priority' or @widget='priority_switch']"
# Odoo 19's title row shows one star for an active task, another for a template or an archived task
TITLE_STARS = "//h1/parent::div//field[@name='priority']"
FORM_STAR_ANCHORS = (
    "//sheet//field[@name='priority'][not(ancestor::field)]",
    "(//sheet//field[@name='priority'][not(ancestor::field)])[2]",
)
# before the title, where OCA project_task_add_very_high moves the star, and below the inline lists
PLACES_IN_THE_SHEET = (("//h1/parent::div", "addprevious"), ("//sheet/notebook", "addnext"))
# the form shows them in its title and in the lists of sub-tasks and of blocking tasks
STAR_COUNTS = {
    "project.view_task_form2": 4,
    "project.view_task_kanban": 1,
    "project.view_task_tree2": 1,
    "project.view_task_calendar": 1,
}
HIDDEN_ON_FLAGGED_PROJECTS = "is_ai_driven"
# computed from the checklist items and the test cases, whose readers are project users
LINE_COUNT_FIELDS = (
    "completion",
    "completion_xml",
    "kanban_checklist",
    "testcase_completion",
    "testcase_completion_xml",
    "kanban_testcases",
)


@tagged("post_install", "-at_install")
class TestTaskViews(TransactionCase):
    def _combined_arch(self, xmlid):
        return self.env.ref(xmlid)._get_combined_arch()

    def _view_node(self, node):
        """Return the view node belongs to: a list inside a form reads its own fields."""
        return next(node.iterancestors(*VIEW_TAGS))

    def test_a_list_hides_the_column_of_a_field_it_never_shows(self):
        """invisible on a field of a list hides only its cells from Odoo 17 on: column_invisible hides the column."""
        view_data = self.env["ir.model.data"].search([("module", "=", MODULE), ("model", "=", "ir.ui.view")])
        self.assertTrue(view_data)
        shown_columns = [
            "%s: %s" % (view.xml_id, field.get("name"))
            for view in self.env["ir.ui.view"].browse(view_data.mapped("res_id"))
            for field in etree.fromstring(view.arch_db).xpath("//tree//field | //list//field")
            if field.get("invisible") in ("1", "True")
        ]
        self.assertEqual(shown_columns, [])

    def test_star_is_hidden_on_tasks_of_flagged_projects(self):
        for xmlid, star_count in STAR_COUNTS.items():
            arch = self._combined_arch(xmlid)
            stars = arch.xpath(STARS)
            self.assertGreaterEqual(len(stars), star_count, xmlid)
            flagged_views = {self._view_node(flag) for flag in arch.xpath("//field[@name='is_ai_driven']")}
            for star in stars:
                self.assertEqual(star.get("invisible"), HIDDEN_ON_FLAGGED_PROJECTS, xmlid)
                self.assertIn(self._view_node(star), flagged_views, xmlid)

    def _core_form_arch(self):
        return etree.fromstring(self.env.ref("project.view_task_form2").arch)

    def _own_form_arch(self):
        return etree.fromstring(self.env.ref("%s.view_task_form2_common" % MODULE).arch)

    def test_form_star_anchors_take_the_two_stars_of_the_core_form_outside_its_lists(self):
        own_exprs = [spec.get("expr") for spec in self._own_form_arch().iter("xpath")]
        self.assertTrue(set(FORM_STAR_ANCHORS) <= set(own_exprs))
        core_arch = self._core_form_arch()
        title_stars = core_arch.xpath(TITLE_STARS)
        self.assertEqual(len(title_stars), 2)
        # an inheriting xpath takes its first match
        self.assertEqual([core_arch.xpath(anchor)[0] for anchor in FORM_STAR_ANCHORS], title_stars)

    def test_form_star_is_hidden_wherever_another_module_puts_it_in_the_sheet(self):
        for place, move_star_there in PLACES_IN_THE_SHEET:
            core_arch = self._core_form_arch()
            getattr(core_arch.xpath(place)[0], move_star_there)(core_arch.xpath(TITLE_STARS)[0])

            arch = apply_inheritance_specs(core_arch, self._own_form_arch())

            stars = arch.xpath(STARS)
            self.assertEqual(len(stars), STAR_COUNTS["project.view_task_form2"], place)
            for star in stars:
                self.assertEqual(star.get("invisible"), HIDDEN_ON_FLAGGED_PROJECTS, place)

    def test_form_shows_the_estimate_the_actual_hours_the_size_and_the_type_together(self):
        arch = self._combined_arch("project.view_task_form2")
        estimate = arch.xpath("//field[@name='priority_level']")[0].getnext()
        actual_hours = estimate.getnext()
        size = actual_hours.getnext()
        self.assertEqual(
            (estimate.get("name"), estimate.get("string"), estimate.get("widget")),
            ("allocated_hours", "Estimate", "float_time"),
        )
        self.assertEqual(
            [actual_hours.get("name"), size.get("name"), size.getnext().get("name")],
            ["actual_hours", "tshirt_estimate", "task_type"],
        )
        size_field = self.env["project.task"].fields_get(["tshirt_estimate"])["tshirt_estimate"]
        self.assertEqual((size.get("string"), size_field["string"], size_field["readonly"]), (None, "Size", True))

    def test_the_form_applies_after_a_view_of_default_priority_installed_later(self):
        """hr_timesheet replaces the form's first allocated_hours in a group, which the Estimate would be were
        the form applied before hr_timesheet's: it is applied after it, whichever module is installed first."""
        core_form = self.env.ref("project.view_task_form2")
        installed_later = self.env["ir.ui.view"].create(
            {
                "name": "project.task.form.installed_later",
                "model": "project.task",
                "inherit_id": core_form.id,
                "arch": "<xpath expr='//sheet' position='inside'><div class='o_installed_later'/></xpath>",
            }
        )
        applied = list(core_form._get_inheriting_views())
        own_form = self.env.ref("project_ai_driven.view_task_form2_common")
        self.assertGreater(applied.index(own_form), applied.index(installed_later))

    def test_estimate_is_editable_wherever_the_form_shows_it(self):
        """The web client saves a field by the modifiers of its last node on the
        form, so one read-only node of the hours would stop the estimate saving.
        """
        arch = self._combined_arch("project.view_task_form2")
        hours_nodes = [
            node for node in arch.xpath("//field[@name='allocated_hours']") if self._view_node(node).tag == "form"
        ]
        self.assertIn("Estimate", [node.get("string") for node in hours_nodes])
        for node in hours_nodes:
            self.assertFalse(node.get("readonly"))


@tagged("post_install", "-at_install")
class TestTaskOutsideProject(ProjectAiDrivenCommon):
    """An internal user without Project rights reads the tasks of a project open to employees."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.internal_user = cls._create_user("Internal Only", "project_ai_driven_internal", "internal@example.com")
        cls.env["project.task.testcase"].create(
            [{"name": "Passed", "task_id": cls.task.id, "state": "passed"}, {"name": "Open", "task_id": cls.task.id}],
        )

    def _kanban_view(self, user):
        kanban_view = self.env.ref("project.view_task_kanban")
        return self.env["project.task"].with_user(user).get_views([(kanban_view.id, "kanban")])

    def _read_every_field(self, user):
        """read() of every task field the user may read that this module and its dependencies
        define: a module installed beside them (hr_timesheet) adds fields of its own rights.
        """
        module = self.env["ir.module.module"].search([("name", "=", MODULE)])
        modules = set((module | module.upstream_dependencies(exclude_states=("uninstallable",))).mapped("name"))
        task = self.task.with_user(user)
        field_names = [
            field_name
            # the fields Odoo 19 reads for a read naming none
            for field_name in task.fields_get(attributes=())
            if set(task._fields[field_name]._modules) <= modules
            # Odoo 19 reads a relation through its model's access: project's role_ids, of roles project users read
            and not (
                task._fields[field_name].relational
                and not self.env[task._fields[field_name].comodel_name].with_user(user).has_access("read")
            )
        ]
        self.env.invalidate_all()
        (task_values,) = task.read(field_names)
        return task_values

    def test_a_reader_outside_project_reads_every_field_but_the_line_counts(self):
        task_values = self._read_every_field(self.internal_user)
        self.assertEqual(task_values["name"], self.task.name)
        self.assertFalse(set(LINE_COUNT_FIELDS) & set(task_values))

    def test_the_task_cards_outside_project_name_no_line_count(self):
        views = self._kanban_view(self.internal_user)
        arch = views["views"]["kanban"]["arch"]
        self.assertFalse(set(LINE_COUNT_FIELDS) & set(etree.fromstring(arch).xpath("//field/@name")))
        self.assertNotRegex(arch, r"\brecord\.(%s)\b" % "|".join(LINE_COUNT_FIELDS))
        self.assertFalse(set(LINE_COUNT_FIELDS) & set(views["models"]["project.task"]))

    def test_a_project_user_reads_and_sees_the_line_counts(self):
        task_values = self._read_every_field(self.user_dev)
        self.assertLessEqual(set(LINE_COUNT_FIELDS), set(task_values))
        self.assertEqual(task_values["testcase_completion"], 50)
        arch = self._kanban_view(self.user_dev)["views"]["kanban"]["arch"]
        self.assertLessEqual(set(LINE_COUNT_FIELDS), set(etree.fromstring(arch).xpath("//field/@name")))
        for raw_field in ("completion_xml", "kanban_checklist", "testcase_completion_xml", "kanban_testcases"):
            self.assertIn("record.%s.raw_value" % raw_field, arch)
