from odoo import SUPERUSER_ID, api

from odoo.addons.project_ai_driven.hooks import clear_estimates_that_are_not_numbers, fill_stage_log


def migrate(cr, version):
    """Log the past of the tasks the stage log does not cover, which an earlier 20.0 version did not fill,
    and set to zero an Estimate that is not a number, which one before 20.0.2.4.1 let a task keep.
    """
    if not version:
        return
    env = api.Environment(cr, SUPERUSER_ID, {})
    fill_stage_log(env)
    clear_estimates_that_are_not_numbers(env)
