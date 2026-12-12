import logging
from collections import defaultdict

import pytz

from .models.project_task import DEADLINE_PLAN_FIELDS, local_date

_logger = logging.getLogger(__name__)

RECORD_DEADLINE_PLANS = """
    UPDATE project_task
       SET date_deadline_planned_end = planned_date_end, date_deadline_project_id = project_id
     WHERE (date_deadline_planned_end, date_deadline_project_id) IS DISTINCT FROM (planned_date_end, project_id)
"""
# The time zones to try: the active assignees' in the order of res.users, then the last writer's if active.
OPEN_AI_DRIVEN_TASKS_WITH_A_PLANNED_END = """
    SELECT task.id, task.planned_date_end, task.date_deadline, array_append(
               ARRAY(SELECT assignee_partner.tz
                       FROM project_task_user_rel assignment
                       JOIN res_users assignee ON assignee.id = assignment.user_id
                       JOIN res_partner assignee_partner ON assignee_partner.id = assignee.partner_id
                      WHERE assignment.task_id = task.id
                        AND assignee.active
                      ORDER BY assignee_partner.name, assignee.login),
               CASE WHEN writer.active THEN author.tz END
           )
      FROM project_task task
      JOIN project_project project ON project.id = task.project_id
      LEFT JOIN project_task_type stage ON stage.id = task.stage_id
      LEFT JOIN res_users writer ON writer.id = task.write_uid
      LEFT JOIN res_partner author ON author.id = writer.partner_id
     WHERE project.is_ai_driven
       AND task.active
       AND task.planned_date_end IS NOT NULL
       AND stage.fold IS NOT TRUE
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
    open tasks (stage not folded, not archived) of AI-driven projects to the date of their planned
    end, in the first known time zone of their active assignees, else of the user who last wrote
    the task if active, else UTC. In SQL, so write dates stay; the other tasks keep their Deadline
    until their planned end or project changes."""
    env.flush_all()
    env.cr.execute(RECORD_DEADLINE_PLANS)
    env.cr.execute(OPEN_AI_DRIVEN_TASKS_WITH_A_PLANNED_END)
    task_ids_by_deadline = defaultdict(list)
    for task_id, planned_date_end, date_deadline, tz_names in env.cr.fetchall():
        known_tz_name = next((candidate for candidate in tz_names if candidate in pytz.all_timezones_set), None)
        deadline = local_date(planned_date_end, known_tz_name)
        if deadline != date_deadline:
            task_ids_by_deadline[deadline].append(task_id)
    for deadline, task_ids in task_ids_by_deadline.items():
        env.cr.execute("UPDATE project_task SET date_deadline = %s WHERE id IN %s", (deadline, tuple(task_ids)))
    env["project.task"].invalidate_model(["date_deadline", *DEADLINE_PLAN_FIELDS])
    _logger.info(
        "Deadline aligned with the planned end on %s open tasks of AI-driven projects",
        sum(len(task_ids) for task_ids in task_ids_by_deadline.values()),
    )


def _depth(task):
    depth = 0
    while task.parent_id:
        task = task.parent_id
        depth += 1
    return depth
