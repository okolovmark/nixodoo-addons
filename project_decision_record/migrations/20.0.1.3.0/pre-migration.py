from odoo.addons.project_ai_driven.hooks import take_over_module


def migrate(cr, version):
    """The access rows of the member roles come from project_decision_record_member_access, now in this module."""
    if not version:
        return
    take_over_module(cr, "project_decision_record_member_access", "project_decision_record")
