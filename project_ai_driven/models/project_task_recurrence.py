from odoo import Command, api, models

# The value of the context key under which core creates the next occurrences: an object of
# this module, which no RPC call can send, so no caller switches the stage rules off with it.
NEXT_OCCURRENCE_CREATION = object()
OCCURRENCE_LINE_FIELDS = ("checklist_item_ids", "testcase_ids")


def is_next_occurrence_creation(env):
    """Whether env is that of core's creation of the next occurrence of a recurrence (_create_next_occurrence)."""
    return env.context.get("project_ai_driven_next_occurrence") is NEXT_OCCURRENCE_CREATION


class ProjectTaskRecurrence(models.Model):
    _inherit = "project.task.recurrence"

    @api.model
    def _get_recurring_fields_to_copy(self):
        """The next task of a recurrence takes the task type of the last one,
        as it takes its estimate, and the Estimate Coefficient that estimate
        applied.
        """
        return [*super()._get_recurring_fields_to_copy(), "task_type", "estimate_coefficient"]

    def _create_next_occurrence_values(self, occurrence_from):
        """The next task of a recurrence, and each of its sub-tasks (core builds
        their values with this method too), takes the checklist items and the
        test cases of the task it repeats from zero, and no question row. Sudo,
        as core reads the task: whoever closes it, the occurrence gets them.
        """
        values = super()._create_next_occurrence_values(occurrence_from)
        for field_name in OCCURRENCE_LINE_FIELDS:
            lines = occurrence_from.sudo()[field_name]
            values[field_name] = [Command.create(line_values) for line_values in lines._get_copy_values_from_zero()]
        return values

    def _create_next_occurrence(self, occurrence_from):
        """Core creates the next task of a recurrence, its sub-tasks included,
        when the task it repeats closes, in the first stage of its project, or
        in the stage of that task when the project lists none. None of the
        three stage rules checks that creation, whichever the stage: a refusal
        would take the closing of the task it repeats with it.
        """
        # Odoo 18 copies the task repeated, and its sub-tasks, in its own env: the key goes on it too.
        # Core returns None: no task created under the key reaches a caller that would write it unchecked.
        marked_context = {"project_ai_driven_next_occurrence": NEXT_OCCURRENCE_CREATION}
        return super(ProjectTaskRecurrence, self.with_context(**marked_context))._create_next_occurrence(
            occurrence_from.with_context(**marked_context)
        )
