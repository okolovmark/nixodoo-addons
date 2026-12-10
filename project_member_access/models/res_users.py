from odoo import models
from odoo.fields import Domain

from .project_member import RESTRICTED_ACCESS_MODES

# The path from a record of each model to its project, "" for the project itself.
PROJECT_PATHS = {
    "project.project": "",
    "project.member": "project_id",
    "project.task": "project_id",
    "project.milestone": "project_id",
    "project.update": "project_id",
    "project.task.burndown.chart.report": "project_id",
}
# Changing them is a project setting.
PROJECT_SETTING_MODELS = ("project.project", "project.milestone", "project.update")
# The role a task operation other than read and write needs.
TASK_OPERATION_ROLE_FIELDS = {"create": "contributor_user_ids", "unlink": "admin_user_ids"}


def on_path(path, field_name):
    return f"{path}.{field_name}" if path else field_name


class ResUsers(models.Model):
    _inherit = "res.users"

    def _project_member_access_domain(self, model_name, operation, grant=False):
        """Return the domain of an access row of model_name for operation, for this user.

        Without grant, the domain of a restriction: outside a Public or Private project,
        or allowed by the user's role. With grant, the domain of a permission: inside
        such a project and allowed, where no permission of core opens what the mode does.

        Field paths only, no ids read from the data: _access_domain caches the domain per
        user. A pull request is read through any of its tasks.
        """
        self.ensure_one()
        if model_name == "project.pull.request":
            readable_tasks = self._project_member_access_domain("project.task", "read")
            return Domain("task_ids", "=", False) | Domain("task_ids", "any", readable_tasks)
        project_path = self._get_project_member_access_paths()[model_name]
        if self._is_system():
            allow = Domain.TRUE
        elif self.share:
            allow = Domain.FALSE
        else:
            allow = self._get_project_member_access_allow(model_name, operation)

        if model_name == "project.member" and operation != "read":
            # Members of a Standard project are kept by Project Administrators, not by everyone.
            return allow
        if grant:
            return Domain(on_path(project_path, "access_mode"), "in", RESTRICTED_ACCESS_MODES) & allow
        return self._get_project_member_access_outside(model_name) | allow

    def _get_project_member_access_paths(self):
        """The model of each access row built here, by the path to its project: a module with
        access rows of its own model adds the model.
        """
        return dict(PROJECT_PATHS)

    def _get_project_member_access_outside(self, model_name):
        project_path = self._get_project_member_access_paths()[model_name]
        outside = Domain(on_path(project_path, "access_mode"), "not in", RESTRICTED_ACCESS_MODES)
        if project_path:
            outside |= Domain(project_path, "=", False)
        return outside

    def _get_project_member_access_held(self, model_name, role_field_name):
        project_path = self._get_project_member_access_paths()[model_name]
        return Domain(on_path(project_path, role_field_name), "in", [self.id])

    def _get_project_member_access_readable(self, model_name):
        if self._has_group("project.group_project_manager"):
            return Domain.TRUE
        project_path = self._get_project_member_access_paths()[model_name]
        return Domain(on_path(project_path, "access_mode"), "=", "public") | self._get_project_member_access_held(
            model_name, "member_user_ids"
        )

    def _get_project_member_access_own(self, model_name):
        """The records of model_name that are the user's own: a task they created, are assigned to or test."""
        return (
            Domain("create_uid", "=", self.id)
            | Domain("user_ids", "in", [self.id])
            | Domain("uat_user_ids", "in", [self.id])
        )

    def _get_project_member_access_allow(self, model_name, operation):
        """The records of model_name that the user's role allows operation on, for an internal user
        who is no settings admin. A module with access rows of its own model overrides it for that model.
        """
        is_project_manager = self._has_group("project.group_project_manager")
        readable = self._get_project_member_access_readable(model_name)
        if operation == "read":
            return readable
        if model_name == "project.member" and operation == "create" and is_project_manager:
            # The rows of the first Admins are inserted once the project is Public or Private:
            # project.member create checks the Admins the project had before them.
            return Domain.TRUE
        if model_name == "project.member":
            managed = self._get_project_member_access_outside(model_name) if is_project_manager else Domain.FALSE
            return self._get_project_member_access_held(model_name, "admin_user_ids") | managed
        if model_name in PROJECT_SETTING_MODELS:
            return self._get_project_member_access_held(model_name, "admin_user_ids")
        if model_name == "project.task" and operation in TASK_OPERATION_ROLE_FIELDS:
            return self._get_project_member_access_held(model_name, TASK_OPERATION_ROLE_FIELDS[operation])
        own = self._get_project_member_access_own(model_name)
        return readable & (own | self._get_project_member_access_held(model_name, "editor_user_ids"))
