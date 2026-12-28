from odoo.addons.project_ai_driven.hooks import take_over_module


def migrate(cr, version):
    """The access modes and the members of a project come from project_member_access, now in this module.

    Its bridge to project_decision_record goes in the same step: left installed by an update that fails
    in between, it would ask the next one to install project_member_access again.
    """
    if not version:
        return
    take_over_module(cr, "project_member_access", "project_ai_driven")
    take_over_module(cr, "project_decision_record_member_access", "project_decision_record")
