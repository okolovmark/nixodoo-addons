from ast import literal_eval

from lxml import etree
from psycopg2 import IntegrityError

from odoo import Command
from odoo.exceptions import AccessError, UserError, ValidationError
from odoo.tests.common import tagged
from odoo.tools import mute_logger

from odoo.addons.base.models.ir_model import MODULE_UNINSTALL_FLAG

from ..models.project_project import ROLE_USER_FIELDS
from .common import PROJECT_USER, MemberAccessCommon


@tagged("post_install", "-at_install")
class TestProjectMembers(MemberAccessCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.admin_row = cls.private_project.member_ids.filtered(lambda member: member.role == "admin")

    def test_role_user_sets_hold_the_role_and_above(self):
        project = self.private_project
        self.assertEqual(project.member_user_ids, self.reader | self.contributor | self.editor | self.admin)
        self.assertEqual(project.contributor_user_ids, self.contributor | self.editor | self.admin)
        self.assertEqual(project.editor_user_ids, self.editor | self.admin)
        self.assertEqual(project.admin_user_ids, self.admin)
        project.member_ids.filtered(lambda member: member.user_id == self.reader).role = "editor"
        self.assertEqual(project.editor_user_ids, self.reader | self.editor | self.admin)

    def test_the_last_admin_is_neither_removed_nor_lowered(self):
        with self.assertRefused(ValidationError, "Admin is the last Admin of Private", "before removing them"):
            self.admin_row.unlink()
        with self.assertRefused(ValidationError, "Admin is the last Admin of Private", "before removing them"):
            self.admin_row.with_user(self.admin).with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        with self.assertRefused(ValidationError, "Admin is the last Admin of Private", "before removing them"):
            self.admin_row.with_user(self.admin).sudo().with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        with self.assertRefused(ValidationError, "Admin is the last Admin of Private", "before removing them"):
            self.private_project.write({"member_ids": [Command.delete(self.admin_row.id)]})
        with self.assertRefused(ValidationError, "Admin is the last Admin of Private", "before lowering theirs"):
            self.admin_row.role = "editor"

    def test_an_uninstall_removes_the_last_admin(self):
        self.admin_row.with_context(**{MODULE_UNINSTALL_FLAG: True}).unlink()
        self.assertFalse(self.admin_row.exists())

    def test_an_archived_admin_is_not_another_admin(self):
        archived_user = self._create_user("archived", PROJECT_USER)
        self.env["project.member"].create(
            {"project_id": self.private_project.id, "user_id": archived_user.id, "role": "admin"}
        )
        archived_user.active = False
        with self.assertRefused(ValidationError, "Admin is the last Admin of Private", "before lowering theirs"):
            self.admin_row.role = "editor"
        with self.assertRefused(ValidationError, "Admin is the last Admin of Private", "before removing them"):
            self.admin_row.unlink()

    def test_the_users_of_each_role_follow_the_members_only(self):
        for field_name in ROLE_USER_FIELDS:
            with self.subTest(field=field_name):
                with self.assertRefused(UserError, "change its members instead"):
                    self.public_project.write({field_name: [Command.link(self.outsider.id)]})
                with self.assertRefused(UserError, "change its members instead"):
                    self.env["project.project"].create(
                        {"name": "Forged", "access_mode": "standard", field_name: [Command.set(self.outsider.ids)]}
                    )
        self.assertNotIn(self.outsider, self.public_project.member_user_ids)

    def test_an_admin_leaves_once_another_member_is_admin(self):
        """Once lowered, the Admin may no longer remove a row: they lower their own role
        on Private and remove their own row on Public.
        """
        for project in self.private_project | self.public_project:
            project.member_ids.filtered(lambda member: member.user_id == self.editor).role = "admin"
        self.admin_row.with_user(self.admin).role = "reader"
        self.admin_row.unlink()
        self.assertEqual(self.private_project.admin_user_ids, self.editor)
        public_admin_row = self.public_project.member_ids.filtered(lambda member: member.user_id == self.admin)
        public_admin_row.with_user(self.admin).unlink()
        self.assertEqual(self.public_project.admin_user_ids, self.editor)

    def test_a_public_or_private_project_has_an_admin(self):
        with self.assertRefused(ValidationError, "needs a member with the role Admin", "Standard"):
            self.standard_project.access_mode = "public"
        with self.assertRefused(ValidationError, "needs a member with the role Admin"):
            self.env["project.project"].create({"name": "Empty", "access_mode": "private"})
        self.standard_project.write(
            {"access_mode": "private", "member_ids": [Command.create({"user_id": self.admin.id, "role": "admin"})]}
        )
        self.assertEqual(self.standard_project.access_mode, "private")

    def test_a_member_is_an_internal_user_once_per_project(self):
        Member = self.env["project.member"]
        with self.assertRefused(ValidationError, "Only an internal user", "Portal"):
            Member.create({"project_id": self.public_project.id, "user_id": self.portal.id})
        with mute_logger("odoo.sql_db"), self.assertRaises(IntegrityError):
            Member.create({"project_id": self.public_project.id, "user_id": self.reader.id})

    def test_the_project_that_develops_this_odoo_is_not_private(self):
        Project = self.env["project.project"].with_context(active_test=False)
        Project.search([("develops_this_odoo", "=", True)]).develops_this_odoo = False
        self.private_project.is_ai_driven = True
        with self.assertRefused(ValidationError, "cannot be Private"):
            self.private_project.develops_this_odoo = True
        self.public_project.write({"is_ai_driven": True, "develops_this_odoo": True})
        with self.assertRefused(ValidationError, "cannot be Private"):
            self.public_project.access_mode = "private"

    def test_people_of_a_private_task_are_members(self):
        with self.assertRefused(ValidationError, "only its members", "Not members: Outsider"):
            self.private_task.user_ids = self.outsider
        with self.assertRefused(ValidationError, "Not members: Outsider"):
            self.private_task.uat_user_ids = self.outsider
        with self.assertRefused(ValidationError, "Not members: Outsider"):
            self.env["project.task"].create(
                {
                    "name": "Assigned",
                    "project_id": self.private_project.id,
                    "user_ids": [Command.set(self.outsider.ids)],
                }
            )
        self.private_task.write(
            {"user_ids": [Command.set(self.editor.ids)], "uat_user_ids": [Command.set(self.reader.ids)]}
        )
        self.public_task.user_ids = self.outsider

    def test_a_project_turning_private_keeps_the_people_of_its_tasks(self):
        self.standard_task.user_ids = self.outsider
        self.standard_project.write(
            {"access_mode": "private", "member_ids": [Command.create({"user_id": self.admin.id, "role": "admin"})]}
        )
        self.assertEqual(self.standard_task.user_ids, self.outsider)

    def test_a_member_keeps_their_project_and_user(self):
        """The write rule reads the row before the write: a row taken to a project
        where its writer is no Admin would carry a role there.
        """
        other_project = self.env["project.project"].create(
            {
                "name": "Other",
                "access_mode": "public",
                "member_ids": [Command.create({"user_id": self.editor.id, "role": "admin"})],
            }
        )
        reader_row = self.private_project.member_ids.filtered(lambda member: member.user_id == self.reader)
        as_admin = reader_row.with_user(self.admin)
        for row in (as_admin, reader_row):
            with self.assertRefused(ValidationError, "keeps their project and their user"):
                row.write({"project_id": other_project.id, "role": "admin"})
        with self.assertRefused(ValidationError, "keeps their project and their user"):
            as_admin.user_id = self.outsider
        with self.assertRaises(AccessError):
            self.env["project.member"].with_user(self.admin).create(
                {"project_id": other_project.id, "user_id": self.admin.id, "role": "admin"}
            )
        as_admin.write({"project_id": self.private_project.id, "user_id": self.reader.id, "role": "contributor"})
        self.assertEqual(other_project.admin_user_ids, self.editor)
        self.assertIn(self.reader, self.private_project.contributor_user_ids)

    def test_members_are_kept_by_the_admins(self):
        Member = self.env["project.member"]
        new_row = Member.with_user(self.admin).create(
            {"project_id": self.private_project.id, "user_id": self.outsider.id}
        )
        new_row.with_user(self.admin).role = "contributor"
        self.assertIn(self.outsider, self.private_project.contributor_user_ids)
        for user in self.editor | self.manager:
            with self.assertRaises(AccessError):
                Member.with_user(user).create({"project_id": self.private_project.id, "user_id": self.employee.id})
        Member.with_user(self.manager).create({"project_id": self.standard_project.id, "user_id": self.employee.id})
        new_row.with_user(self.admin).unlink()
        self.assertNotIn(self.outsider, self.private_project.member_user_ids)

    def test_a_settings_administrator_adds_members_anywhere(self):
        row = (
            self.env["project.member"]
            .with_user(self.sysadmin)
            .create({"project_id": self.private_project.id, "user_id": self.outsider.id, "role": "admin"})
        )
        self.assertEqual(row.project_id, self.private_project)

    def test_nobody_makes_themselves_admin(self):
        """The create rule sees the new row, where an Admin row admits its own creator, and passes
        every row of a Project Administrator: the Admins the project had before decide.
        """
        Member = self.env["project.member"]
        for project in self.standard_project | self.public_project:
            with self.assertRefused(AccessError, "Only an Admin of %s adds its members" % project.name):
                Member.with_user(self.outsider).create(
                    {"project_id": project.id, "user_id": self.outsider.id, "role": "admin"}
                )
        with self.assertRaises(AccessError):
            Member.with_user(self.manager).create(
                {"project_id": self.public_project.id, "user_id": self.manager.id, "role": "admin"}
            )
        self.standard_project.with_user(self.manager).write(
            {
                "access_mode": "private",
                "member_ids": [
                    Command.create({"user_id": self.manager.id, "role": "admin"}),
                    Command.create({"user_id": self.reader.id, "role": "admin"}),
                ],
            }
        )
        self.assertEqual(self.standard_project.admin_user_ids, self.manager | self.reader)

    def test_a_project_administrator_names_another_user_as_the_first_admin(self):
        """x2many fields are written last: the rows are created once the project is Public or
        Private, the manager not among its Admins.
        """
        Project = self.env["project.project"].with_user(self.manager)
        first_admins = [Command.create({"user_id": self.reader.id, "role": "admin"})]
        for access_mode in ("public", "private"):
            with self.subTest(access_mode=access_mode):
                created_project = Project.create(
                    {"name": "Created", "access_mode": access_mode, "member_ids": first_admins}
                )
                switched_project = Project.create({"name": "Switched"})
                switched_project.write({"access_mode": access_mode, "member_ids": first_admins})
                for project in created_project | switched_project:
                    self.assertEqual(project.member_user_ids, self.reader)
                    self.assertEqual(project.admin_user_ids, self.reader)
                    with self.assertRefused(AccessError, "not allowed to modify", "project.project"):
                        project.write({"member_ids": [Command.create({"user_id": self.employee.id})]})
                    with self.assertRefused(AccessError, "Only an Admin of %s adds its members" % project.name):
                        self.env["project.member"].with_user(self.manager).create(
                            {"project_id": project.id, "user_id": self.employee.id}
                        )

    def test_a_project_administrator_names_another_user_as_the_first_admin_of_a_keyed_project(self):
        """The task key sequence is linked after the rows are created, when the manager no longer
        writes the project.
        """
        Project = self.env["project.project"].with_user(self.manager)
        first_admins = [Command.create({"user_id": self.reader.id, "role": "admin"})]
        for access_mode, key in (("public", "ZQPUBLIC"), ("private", "ZQPRIVATE")):
            with self.subTest(access_mode=access_mode, path="create"):
                created_project = Project.with_context(test_project_key=True).create(
                    {"name": "Created", "access_mode": access_mode, "member_ids": first_admins}
                )
                self.assertTrue(created_project.key)
                self.assertEqual(created_project.task_key_sequence_id.prefix, "%s-" % created_project.key)
                self.assertEqual(created_project.admin_user_ids, self.reader)
            with self.subTest(access_mode=access_mode, path="switch"):
                switched_project = Project.create({"name": "Switched"})
                self.assertFalse(switched_project.key or switched_project.task_key_sequence_id)
                switched_project.with_context(test_project_key=True).write(
                    {"access_mode": access_mode, "key": key, "member_ids": first_admins}
                )
                self.assertEqual(switched_project.task_key_sequence_id.prefix, "%s-" % key)
                self.assertEqual(switched_project.admin_user_ids, self.reader)

    def test_an_admin_without_the_project_administrator_group_saves_no_members_or_access(self):
        project = self.public_project.with_user(self.admin)
        for vals in ({"member_ids": [Command.create({"user_id": self.outsider.id})]}, {"access_mode": "private"}):
            with self.assertRefused(AccessError, "You are not allowed to modify", "project.project"):
                project.write(vals)

    def test_the_form_shows_the_mode_and_the_members(self):
        arch = self.env.ref("project.edit_project")._get_combined_arch()
        visibility = arch.xpath("//field[@name='privacy_visibility']")[0]
        self.assertIn("access_mode", [node.get("name") for node in visibility.itersiblings(preceding=True)])
        self.assertEqual(literal_eval(visibility.get("attrs")), {"invisible": [("access_mode", "!=", "standard")]})
        members_list = arch.xpath("//page[@name='members']/field[@name='member_ids']/tree")[0]
        self.assertEqual(members_list.get("editable"), "bottom")
        self.assertEqual([field.get("name") for field in members_list.iter("field")], ["user_id", "role"])
        for member_user in arch.xpath(
            "//page[@name='members']/field[@name='member_ids']/*[self::tree or self::form]//field[@name='user_id']"
        ):
            self.assertEqual(literal_eval(member_user.get("attrs")), {"readonly": [("id", "!=", False)]})
        self.assertTrue(arch.xpath("//page[@name='members']/field[@name='member_ids']/kanban"), "cards on a phone")

    def test_the_members_page_explains_the_roles(self):
        arch = self.env.ref("project.edit_project")._get_combined_arch()
        members_field = arch.xpath("//page[@name='members']/field[@name='member_ids']")[0]
        role_help = members_field.xpath("preceding-sibling::details")
        self.assertEqual(len(role_help), 1, "one role table above the members list")
        role_help = role_help[0]
        self.assertIsNone(role_help.get("open"), "closed by default")
        self.assertEqual(role_help.findtext("summary"), "What each role can do")
        role_table = role_help.xpath(".//div[contains(@class, 'table-responsive')]/table")
        self.assertEqual(len(role_table), 1, "the table scrolls inside its wrapper")
        self.assertEqual(
            [cell.text for cell in role_table[0].xpath("thead/tr/*")],
            ["Action", "Reader", "Contributor", "Editor", "Admin"],
        )
        self.assertEqual(
            [tuple(cell.text for cell in row) for row in role_table[0].xpath("tbody/tr")],
            [
                ("Read tasks, post in the chatter", "yes", "yes", "yes", "yes"),
                ("Create a task, or move one in", "no", "yes", "yes", "yes"),
                ("Edit an own task (creator, assignee, UAT user)", "yes", "yes", "yes", "yes"),
                ("Edit somebody else's task", "no", "no", "yes", "yes"),
                ("Move the stage of a task one is assigned to", "yes", "yes", "yes", "yes"),
                ("Move the stage of another task", "no", "no", "yes", "yes"),
                ("Change assignees, on create too", "no", "no", "no", "yes"),
                ("Change UAT users of a task one is assigned to", "yes", "yes", "yes", "yes"),
                ("Change UAT users of other tasks, on create too", "no", "no", "yes", "yes"),
                ("Delete a task", "no", "no", "no", "yes"),
                ("Members, Access, stages, milestones, updates", "no", "no", "no", "yes"),
            ],
        )
        notes = [" ".join("".join(note.itertext()).split()) for note in role_help.xpath("p")]
        self.assertEqual(len(notes), 2, "one note on users without a role, one on adding members")
        without_role, adding_members = notes
        self.assertTrue(without_role.startswith("Without a role: in a Public project an internal user is a Reader."))
        self.assertIn("A Project Administrator is a Reader of every project", without_role)
        self.assertIn("a Settings administrator is an Admin of every project.", without_role)
        self.assertTrue(
            adding_members.startswith(
                "Adding members and Admins: the Admins of this project and Settings administrators add members,"
                " change roles and remove members."
            )
        )
        self.assertIn(
            "Saving members or Access on this form also needs the Project / Administrator group: a role opens"
            " nothing that a user's Odoo groups do not.",
            adding_members,
        )
        self.assertIn(
            "That group alone does not make anyone an Admin here: to become one, ask an Admin", adding_members
        )
        self.assertIn(
            "A Project Administrator names the first Admins, themselves or other users, in the same save that makes"
            " a project Public or Private.",
            adding_members,
        )
        self.assertTrue(
            adding_members.endswith("Once another member is Admin, an Admin can lower or remove their own role.")
        )
        self.assertNotIn("must be one of them", adding_members)
        self.assertNotIn("while it is Standard", adding_members)
        self.assertNotIn("Nobody can make themselves Admin", adding_members)

    def test_sharing_is_hidden_inside(self):
        shown_on_portal_outside = {
            "invisible": ["|", ("privacy_visibility", "!=", "portal"), ("access_mode", "!=", "standard")]
        }
        form_arch = self._arch_with_this_module(
            "project.edit_project", "project_project_view_form_inherit_member_access"
        )
        share_buttons = form_arch.xpath(
            "//header/button[@name='%s']" % self.env.ref("project.project_share_wizard_action").id
        )
        collaborators_buttons = form_arch.xpath(
            "//div[@name='button_box']/button[@name='%s']" % self.env.ref("project.project_collaborator_action").id
        )
        self.assertEqual(len(share_buttons), 2)
        self.assertEqual(len(collaborators_buttons), 1)
        for button in share_buttons + collaborators_buttons:
            self.assertEqual(literal_eval(button.get("attrs")), shown_on_portal_outside)
        kanban_arch = self._arch_with_this_module(
            "project.view_project_kanban", "project_project_view_kanban_inherit_member_access"
        )
        share_item = kanban_arch.xpath("//a[@name='%s']" % self.env.ref("project.project_share_wizard_action").id)[0]
        self.assertIn("record.access_mode.raw_value == 'standard'", share_item.get("t-if"))
        self.assertTrue(kanban_arch.xpath("./field[@name='access_mode']"))

    def _arch_with_this_module(self, view_xmlid, inheriting_view_name):
        """The core view with the view of this module alone applied: other modules may
        rebuild the parts it changes, such as the button box.
        """
        View = self.env["ir.ui.view"]
        return View.apply_inheritance_specs(
            etree.fromstring(self.env.ref(view_xmlid).arch),
            etree.fromstring(self.env.ref("project_member_access.%s" % inheriting_view_name).arch),
        )

    def test_the_form_loads_with_its_members(self):
        views = self.env["project.project"].get_views([(self.env.ref("project.edit_project").id, "form")])
        self.assertIn("access_mode", views["models"]["project.project"])
        self.assertTrue({"user_id", "role"} <= set(views["models"]["project.member"]))
