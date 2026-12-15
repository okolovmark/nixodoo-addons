from odoo import _, api, models
from odoo.exceptions import UserError
from odoo.tools import table_exists


class IrModuleModule(models.Model):
    _inherit = "ir.module.module"

    @api.depends_context("module_technical_name")
    def _compute_display_name(self):
        return super()._compute_display_name()

    # at_uninstall: a client can send the uninstall flag in its context; an uninstall deletes no module
    # record with it (base_import_module deletes the imported ones without the flag)
    @api.ondelete(at_uninstall=True)
    def _unlink_except_holdout_module(self):
        """A module that holdout scenarios name, archived ones included, is not deleted."""
        Scenario = self.env["project.holdout.scenario"]
        # base_import_module deletes modules uninstalled with this one after their tables are dropped.
        if not table_exists(self.env.cr, Scenario._table):
            return
        # Sudo: a deleter of modules need not read the tasks of the scenarios.
        scenarios = Scenario.sudo().with_context(active_test=False).search([("module_id", "in", self.ids)])
        if scenarios:
            raise UserError(
                _("Holdout scenarios name these modules, which cannot be deleted: %s")
                % ", ".join(sorted(scenarios.module_id.mapped("name")))
            )

    def name_get(self):
        """The technical name under the context key module_technical_name: a task names its modules by it."""
        if self.env.context.get("module_technical_name"):
            return [(module.id, module.name) for module in self]
        return super().name_get()
