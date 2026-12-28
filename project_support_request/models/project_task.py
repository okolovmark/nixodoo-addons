from odoo import api, models

# Sent to a user over the bus when their open requests changed: the header item loads its data on it.
REQUESTS_NOTIFICATION = "project_support_request/requests_changed"
# What decides whether the header item counts a task for a user, and under which tab.
COUNTED_BY_FIELDS = {"active", "parent_id", "project_id", "stage_id", "task_type", "uat_user_ids"}
# Odoo moves the sub-tasks of a task along with it, without a write on them.
MOVED_BY_FIELDS = {"parent_id", "project_id"}


class ProjectTask(models.Model):
    _inherit = "project.task"

    @api.model_create_multi
    def create(self, vals_list):
        tasks = super().create(vals_list)
        tasks._get_support_request_users()._bus_send(REQUESTS_NOTIFICATION, {})
        return tasks

    def write(self, vals):
        if COUNTED_BY_FIELDS.isdisjoint(vals):
            return super().write(vals)
        changed_tasks = self if MOVED_BY_FIELDS.isdisjoint(vals) else self | self.sudo()._get_all_subtasks()
        users = changed_tasks._get_support_request_users()
        result = super().write(vals)
        (users | changed_tasks._get_support_request_users())._bus_send(REQUESTS_NOTIFICATION, {})
        return result

    def unlink(self):
        # Odoo deletes the sub-tasks of a task with it.
        users = (self | self.sudo()._get_all_subtasks())._get_support_request_users()
        result = super().unlink()
        users._bus_send(REQUESTS_NOTIFICATION, {})
        return result

    def _get_support_request_users(self):
        """The users who filed the support requests among the tasks: the internal UAT users of those of the
        project that develops this Odoo."""
        # Sudo: whoever changes the request, a reader of its project or not, its filer's header item changes.
        requests_sudo = self.sudo().filtered(lambda task: task.project_id.develops_this_odoo)
        return requests_sudo.uat_user_ids.filtered(lambda user: not user.share)
