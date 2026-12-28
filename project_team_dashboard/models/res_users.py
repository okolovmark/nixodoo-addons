from odoo import fields, models

# Priority is not among them: the chart always shows it
GANTT_COLUMN_KEYS = (
    "assignees",
    "start",
    "end",
    "planned_hours",
    "spent_hours",
    "progress",
    "stage",
    "size",
    "task_type",
    "tags",
)
GANTT_DEFAULT_COLUMN_KEYS = ("assignees", "end", "planned_hours", "spent_hours", "stage")


class ResUsers(models.Model):
    _inherit = "res.users"

    dashboard_default_project_id = fields.Many2one(
        "project.project",
        string="Default Dashboard Project",
        domain=[("is_template", "=", False)],
        user_writeable=True,
        help="Project selected by default when opening the Team Dashboard.",
    )
    gantt_columns = fields.Char(
        string="Gantt Columns",
        default=",".join(GANTT_DEFAULT_COLUMN_KEYS),
        user_writeable=True,
        help="Comma-separated attribute columns shown in the left pane of the Gantt chart.",
    )

    def _get_gantt_columns(self):
        """The keys of the columns the user picked, in the order of the chart. A choice stored while the
        chart had a Deadline column shows End in its place."""
        self.ensure_one()
        chosen_keys = {"end" if key == "deadline" else key for key in (self.gantt_columns or "").split(",")}
        return [key for key in GANTT_COLUMN_KEYS if key in chosen_keys]
