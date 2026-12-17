from odoo import models
from odoo.osv import expression

from .project_member import RESTRICTED_ACCESS_MODES

# Per model of a rule: the path to its project and the path to its task, "" for the record itself.
ACCESS_PATHS = {
    "project.project": ("", None),
    "project.member": ("project_id", None),
    "project.task": ("project_id", ""),
    "project.task.checklist.item": ("project_id", "task_id"),
    "project.task.question": ("project_id", "task_id"),
    "project.task.testcase": ("project_id", "task_id"),
    "project.task.session": ("project_id", "task_id"),
    "project.holdout.scenario": ("project_id", "task_id"),
    "project.holdout.result": ("project_id", "task_id"),
    "project.pull.request": ("task_ids.project_id", "task_ids"),
    "report.project.task.user": ("project_id", None),
    "project.task.burndown.chart.report": ("project_id", None),
    "project.milestone": ("project_id", None),
    "project.update": ("project_id", None),
}
# Changing them is a project setting.
PROJECT_SETTING_MODELS = ("project.project", "project.milestone", "project.update")
# The role a task operation other than read and write needs.
TASK_OPERATION_ROLE_FIELDS = {"create": "contributor_user_ids", "unlink": "admin_user_ids"}


def on_path(path, field_name):
    return "%s.%s" % (path, field_name) if path else field_name


class ResUsers(models.Model):
    _inherit = "res.users"

    def _project_member_access_domain(self, model_name, operation, grant=False):
        """Return the domain of a record rule of model_name for operation, for this user.

        Without grant, the global rule: outside a Public or Private project, or allowed
        by the user's role. With grant, the rule of internal users: inside such a project
        and allowed, so that no group rule of another module denies it.

        Field paths only, and constant leaves for constant branches: ir.rule caches the
        evaluated domain per user, and check_access_rule evaluates it in filtered_domain.
        On a path through many tasks each leaf means "one of them": such a rule ORs its leaves only.
        """
        self.ensure_one()
        project_path = self._get_project_member_access_paths()[model_name][0]
        inside = [(on_path(project_path, "access_mode"), "in", RESTRICTED_ACCESS_MODES)]
        if self._is_system():
            allow = expression.TRUE_DOMAIN
        elif self.share:
            allow = expression.FALSE_DOMAIN
        else:
            allow = self._get_project_member_access_allow(model_name, operation)

        if model_name == "project.member" and operation != "read":
            # Members of a Standard project are kept by Project Administrators, not by everyone.
            return allow
        if grant:
            return expression.AND([inside, allow])
        return expression.OR([self._get_project_member_access_outside(model_name), allow])

    def _get_project_member_access_paths(self):
        """The model of each rule built here, by the path to its project and to its task: a module
        with rules of its own model adds the model.
        """
        return dict(ACCESS_PATHS)

    def _get_project_member_access_outside(self, model_name):
        project_path, task_path = self._get_project_member_access_paths()[model_name]
        outside = [(on_path(project_path, "access_mode"), "not in", RESTRICTED_ACCESS_MODES)]
        if project_path:
            outside = expression.OR([[(project_path, "=", False)], outside])
        if task_path and self.env[model_name]._fields[task_path].type == "many2many":
            outside = expression.OR([[(task_path, "=", False)], outside])
        return outside

    def _get_project_member_access_held(self, model_name, role_field_name):
        project_path = self._get_project_member_access_paths()[model_name][0]
        return [(on_path(project_path, role_field_name), "in", [self.id])]

    def _get_project_member_access_readable(self, model_name):
        if self.has_group("project.group_project_manager"):
            return expression.TRUE_DOMAIN
        project_path = self._get_project_member_access_paths()[model_name][0]
        return expression.OR(
            [
                [(on_path(project_path, "access_mode"), "=", "public")],
                self._get_project_member_access_held(model_name, "member_user_ids"),
            ]
        )

    def _get_project_member_access_own(self, model_name):
        """The records of model_name that are the user's own: of a task they created, are assigned to or test."""
        task_path = self._get_project_member_access_paths()[model_name][1]
        return expression.OR(
            [
                [(on_path(task_path, "create_uid"), "=", self.id)],
                [(on_path(task_path, "user_ids"), "in", [self.id])],
                [(on_path(task_path, "uat_user_ids"), "in", [self.id])],
            ]
        )

    def _get_project_member_access_allow(self, model_name, operation):
        """The records of model_name that the user's role allows operation on, for an internal user
        who is no settings admin. A module with rules of its own model overrides it for that model.
        """
        is_project_manager = self.has_group("project.group_project_manager")
        readable = self._get_project_member_access_readable(model_name)
        if operation == "read":
            return readable
        if model_name == "project.member" and operation == "create" and is_project_manager:
            # The rows of the first Admins are inserted once the project is Public or Private:
            # project.member create checks the Admins the project had before them.
            return expression.TRUE_DOMAIN
        if model_name == "project.member":
            managed = (
                self._get_project_member_access_outside(model_name) if is_project_manager else expression.FALSE_DOMAIN
            )
            return expression.OR([self._get_project_member_access_held(model_name, "admin_user_ids"), managed])
        if model_name in PROJECT_SETTING_MODELS:
            return self._get_project_member_access_held(model_name, "admin_user_ids")
        if model_name == "project.task" and operation in TASK_OPERATION_ROLE_FIELDS:
            return expression.AND(
                [readable, self._get_project_member_access_held(model_name, TASK_OPERATION_ROLE_FIELDS[operation])]
            )
        own = self._get_project_member_access_own(model_name)
        return expression.AND(
            [readable, expression.OR([own, self._get_project_member_access_held(model_name, "editor_user_ids")])]
        )
