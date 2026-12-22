from odoo import SUPERUSER_ID, api


def uninstall_hook(cr, registry):
    """An open activity restricts the deletion of its type, which an uninstall deletes before the
    model whose removal would delete the activity.
    """
    env = api.Environment(cr, SUPERUSER_ID, {})
    env["mail.activity"].search([("res_model", "=", "account.decision")]).unlink()
