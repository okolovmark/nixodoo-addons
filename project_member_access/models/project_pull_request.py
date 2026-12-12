import functools

from odoo import _, api, models
from odoo.exceptions import AccessError
from odoo.fields import Domain

from .project_member import RESTRICTED_ACCESS_MODES


class ProjectPullRequest(models.Model):
    _inherit = "project.pull.request"

    @api.model_create_multi
    def create(self, vals_list):
        pull_requests = super().create(vals_list)
        pull_requests._ensure_restricted_tasks_written()
        return pull_requests

    def write(self, vals):
        self._ensure_restricted_tasks_written()
        result = super().write(vals)
        if "task_ids" in vals:
            # again for the tasks linked: those unlinked were checked before
            self._ensure_restricted_tasks_written()
        return result

    def unlink(self):
        self._ensure_restricted_tasks_written()
        return super().unlink()

    def _check_access(self, operation):
        """The rules apply by SQL here, as a search applies them: filtered_domain, which
        Odoo 19 checks the access of records with, maps all the tasks of a pull request
        into one value per leaf, where SQL reads "one of them". As Odoo 19's search does,
        archived tasks included: a pull request whose tasks are all archived still has
        tasks to be read through.
        """
        if self.env.su or not any(self._ids):
            return super()._check_access(operation)
        refusal = super(ProjectPullRequest, self.browse())._check_access(operation)
        if refusal:
            # the access rights of the model refuse them all
            return self, refusal[1]
        domain = self.env["ir.rule"]._compute_domain(self._name, operation)
        if domain.is_true():
            return None
        record_ids = tuple(record_id for record_id in self._ids if record_id)
        # sudo: the rules' domain is the filter, read as Odoo 19's search reads the read rules
        self_sudo = self.sudo().with_context(active_test=False)
        allowed_ids = set(self_sudo.search(Domain("id", "in", record_ids) & domain).ids)
        forbidden = self.browse([record_id for record_id in record_ids if record_id not in allowed_ids])
        if not forbidden:
            return None
        return forbidden, functools.partial(self.env["ir.rule"]._make_access_error, operation, forbidden)

    @api.model
    def _find_or_create(self, link):
        # sudo: the pull request of a link exists once, also when its tasks are all hidden to the user
        pull_request = self.sudo().search([("url", "=", link.url)])
        return pull_request.with_env(self.env) if pull_request else super()._find_or_create(link)

    def _ensure_restricted_tasks_written(self):
        """Refuse to change these pull requests unless the user writes each of their tasks
        in a Public or Private project, archived included: such a task shows them, and
        linking one changes it. The user may have linked a pull request of a hidden task
        to their own.
        """
        if self.env.su or self.env.user._is_system():
            return
        restricted_tasks = (
            self.sudo()
            .with_context(active_test=False)
            .task_ids.filtered(lambda task: task.project_id.access_mode in RESTRICTED_ACCESS_MODES)
        )
        if restricted_tasks.with_env(self.env)._filtered_access("write") != restricted_tasks:
            raise AccessError(
                _("A pull request linked to a task you cannot edit is changed only by those who edit that task.")
            )
