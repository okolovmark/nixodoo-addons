from odoo import models


class ProjectHoldoutResult(models.Model):
    _name = "project.holdout.result"
    _inherit = ["project.holdout.result", "project.member.access.line.mixin"]
