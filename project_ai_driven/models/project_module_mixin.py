from odoo import api, models
from odoo.exceptions import ValidationError

# Marked for an upgrade or a removal, a module is still installed.
INSTALLED_MODULE_STATES = ("installed", "to upgrade", "to remove")


class ProjectModuleMixin(models.AbstractModel):
    """A record naming the installed modules it concerns: its create and write check the modules
    they add with _check_modules_installed. A model naming them in module_ids also declares
    module_names and finds what a write adds with _get_former_modules and _get_added_modules.
    """

    _name = "project.module.mixin"
    _description = "Record Naming Installed Modules"

    @api.depends("module_ids.name")
    def _compute_module_names(self):
        for record in self:
            record.module_names = ", ".join(sorted(record.module_ids.mapped("name"))) or False

    def _get_former_modules(self, vals):
        if "module_ids" not in vals:
            return {}
        # Sudo: a task's module_ids carry groups; a writer outside them is refused by the write, not this read.
        return {record.id: record.module_ids for record in self.sudo()}

    def _get_added_modules(self, former_modules):
        added_modules = self.env["ir.module.module"]
        # Sudo, as the former modules above.
        for record in self.sudo().filtered(lambda record: record.id in former_modules):
            added_modules |= record.module_ids - former_modules[record.id]
        return added_modules

    def _check_modules_installed(self, modules):
        """Callers pass only the modules they add: one already on a record stays when it is
        uninstalled. Runs after the write, as a constraint does, so the refusal rolls the write back.
        """
        # Sudo: only Project / User and Settings read modules, which a caller need not be.
        not_installed_modules = modules.sudo().filtered(lambda module: module.state not in INSTALLED_MODULE_STATES)
        if not_installed_modules:
            raise ValidationError(
                self._get_not_installed_modules_message() % ", ".join(sorted(not_installed_modules.mapped("name")))
            )

    def _get_not_installed_modules_message(self):
        """The refusal of modules not installed, %s standing for their names."""
        return self.env._("Only an installed module can be added. Not installed: %s")
