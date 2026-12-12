import logging
from collections import defaultdict

from .models.project_task import DEADLINE_PLAN_FIELDS

_logger = logging.getLogger(__name__)

RECORD_DEADLINE_PLANS = """
    UPDATE project_task
       SET date_deadline_planned_end = planned_date_end, date_deadline_project_id = project_id
     WHERE (date_deadline_planned_end, date_deadline_project_id) IS DISTINCT FROM (planned_date_end, project_id)
"""
ALIGN_OPEN_AI_DRIVEN_TASKS = """
    UPDATE project_task task
       SET date_deadline = task.planned_date_end
      FROM project_project project
     WHERE project.id = task.project_id
       AND project.is_ai_driven
       AND task.active
       AND task.planned_date_end IS NOT NULL
       AND task.date_deadline IS DISTINCT FROM task.planned_date_end
       AND NOT EXISTS (SELECT 1 FROM project_task_type stage WHERE stage.id = task.stage_id AND stage.fold)
 RETURNING task.id
"""


def post_init_hook(env):
    roll_up_planned_dates(env)
    align_deadlines_with_planned_ends(env)


def roll_up_planned_dates(env):
    """Roll the planned dates of every task with sub-tasks up from them.

    The roll-up only runs when a sub-task changes, so the tasks that have sub-tasks when the
    module is installed keep the dates they were given by hand until it is recomputed here.
    Parents are recomputed deepest first, so a milestone reads tasks already rolled up.
    """
    Task = env["project.task"]
    candidate_ids = set()
    for subtask in Task.search([("parent_id", "!=", False)]):
        ancestor = subtask.parent_id
        while ancestor and ancestor.id not in candidate_ids:
            candidate_ids.add(ancestor.id)
            ancestor = ancestor.parent_id
    candidate_ids_by_depth = defaultdict(list)
    for task in Task.browse(candidate_ids):
        candidate_ids_by_depth[_depth(task)].append(task.id)
    rolled_up_count = 0
    for depth in sorted(candidate_ids_by_depth, reverse=True):
        parents = Task.browse(candidate_ids_by_depth[depth]).filtered("child_ids")
        for field_name in ("planned_date_start", "planned_date_end"):
            env.add_to_compute(Task._fields[field_name], parents)
        env.flush_all()
        rolled_up_count += len(parents)
    _logger.info("Planned dates rolled up from sub-tasks on %s tasks", rolled_up_count)


def align_deadlines_with_planned_ends(env):
    """Record the plan of every task as the one its Deadline follows, then set the Deadline of the
    open tasks (stage not folded, not archived) of AI-driven projects to their planned end. In SQL,
    so write dates stay; the other tasks keep their Deadline until their planned end or project
    changes."""
    env.flush_all()
    env.cr.execute(RECORD_DEADLINE_PLANS)
    env.cr.execute(ALIGN_OPEN_AI_DRIVEN_TASKS)
    aligned_count = len(env.cr.fetchall())
    env["project.task"].invalidate_model(["date_deadline", *DEADLINE_PLAN_FIELDS])
    _logger.info("Deadline aligned with the planned end on %s open tasks of AI-driven projects", aligned_count)


def _depth(task):
    depth = 0
    while task.parent_id:
        task = task.parent_id
        depth += 1
    return depth
