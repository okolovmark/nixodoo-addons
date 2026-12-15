from odoo import models


class ProjectHoldoutScenario(models.Model):
    _name = "project.holdout.scenario"
    _inherit = ["project.holdout.scenario", "project.member.access.line.mixin"]
