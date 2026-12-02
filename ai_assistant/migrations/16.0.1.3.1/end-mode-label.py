from odoo import SUPERUSER_ID, api


def migrate(cr, version):
    """Label again the questions of a mode: the new column was filled while ai_assistant loaded, before the modules
    that add modes could name theirs."""
    if not version:
        return
    env = api.Environment(cr, SUPERUSER_ID, {})
    exchanges = env["ai.assistant.exchange"].search([("assistant_mode", "!=", False)])
    env.add_to_compute(exchanges._fields["assistant_mode_label"], exchanges)
    exchanges.flush_recordset(["assistant_mode_label"])
