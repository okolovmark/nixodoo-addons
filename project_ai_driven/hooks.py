import html
import logging
import re
from collections import defaultdict

_logger = logging.getLogger(__name__)

# The cases of fill_stage_log, in the words of its log line.
PAST_CASES = {
    "tracked_task": "tasks with stage changes in the chatter",
    "tracked_start": "stages they were created in",
    "tracked_move": "stage changes",
    "untracked_end": "current stages the chatter does not end at",
    "undated_end": "such stages left out for want of a later stage date",
    "stage_date": "stages of the other tasks from their last stage update",
    "creation": "stages of the other tasks from their creation",
    "undated": "rows left out for want of a date",
}
# A tracked value in the body of a tracking message, as mail.mail_tracking_template renders it on Odoo 20:
# "old → <b>new</b> <i>(label)</i>", escaped, "None" for an empty value. A text holds no "<" or ">" unescaped.
TRACKED_VALUE = re.compile(r"(?:^|>)([^<>]*?) → <b>([^<>]*)</b> <i>\(([^<>]*)\)</i>")
NO_TRACKED_VALUE = "None"
# The tasks that get a past: those without a row, and those whose first row is recorded, the first change
# since the log began. The end of a task's past is its stage and last stage update or, for a task with rows,
# the stage its first row left, at a date not known; its past is dated before that row.
UNLOGGED_TASKS = """
    SELECT task.id, task.project_id, task.create_date, task.create_uid,
           CASE WHEN first_row.task_id IS NULL THEN task.stage_id ELSE first_row.previous_stage_id END AS stage_id,
           CASE WHEN first_row.task_id IS NULL THEN task.date_last_stage_update END AS date_last_stage_update,
           first_row.date AS first_logged_date
      FROM project_task task
 LEFT JOIN (
            SELECT DISTINCT ON (log.task_id) log.task_id, log.date, log.previous_stage_id, log.source
              FROM project_task_stage_log log
          ORDER BY log.task_id, log.date, log.id
           ) first_row ON first_row.task_id = task.id
     WHERE first_row.task_id IS NULL
        OR first_row.source = 'live'
"""
# The tracking messages of those tasks that may name a stage change, before the first row of their task.
TRACKING_MESSAGES = f"""
    SELECT message.id, message.res_id, message.date, message.author_id, message.body
      FROM mail_message message
      JOIN ({UNLOGGED_TASKS}) task ON task.id = message.res_id
     WHERE message.model = 'project.task'
       AND message.message_type = 'tracking'
       AND EXISTS (SELECT 1 FROM unnest(%(markers)s::text[]) marker WHERE strpos(message.body, marker) > 0)
       AND (task.first_logged_date IS NULL OR message.date < task.first_logged_date)
"""
# The columns of the tracked stage changes that fill_stage_log reads from the messages.
TRACKED_COLUMNS = (
    "message_ids",
    "task_ids",
    "dates",
    "author_ids",
    "old_stage_ids",
    "new_stage_ids",
    "old_stage_names",
    "new_stage_names",
)
# One statement: every part reads the log as it was before the first row went in.
FILL_STAGE_LOG = f"""
    WITH unlogged_task AS ({UNLOGGED_TASKS}),
    tracked AS (
        SELECT *
          FROM unnest(
                   %(message_ids)s::integer[], %(task_ids)s::integer[], %(dates)s::timestamp[],
                   %(author_ids)s::integer[], %(old_stage_ids)s::integer[], %(new_stage_ids)s::integer[],
                   %(old_stage_names)s::varchar[], %(new_stage_names)s::varchar[]
               ) AS tracked(message_id, task_id, date, author_id, old_stage_id, new_stage_id,
                            old_stage_name, new_stage_name)
    ),
    move AS (
        SELECT task.id AS task_id,
               task.stage_id AS current_stage_id,
               task.create_date,
               task.create_uid,
               task.date_last_stage_update,
               tracked.date,
               tracked.author_id,
               tracked.old_stage_id,
               tracked.new_stage_id,
               tracked.old_stage_name,
               tracked.new_stage_name,
               -- a tracked name that stands for no stage of the database is still a stage
               CASE WHEN task.stage_id IS NULL THEN tracked.new_stage_name IS NOT NULL
                    ELSE tracked.new_stage_id IS DISTINCT FROM task.stage_id
               END AS ends_elsewhere,
               row_number() OVER task_moves AS position,
               count(*) OVER (PARTITION BY task.id) AS move_count
          FROM tracked
          JOIN unlogged_task task ON task.id = tracked.task_id
        WINDOW task_moves AS (PARTITION BY task.id ORDER BY tracked.date, tracked.message_id)
    ),
    untracked_task AS (
        SELECT task.*,
               stage.name->>'en_US' AS stage_name,
               COALESCE(
                   task.date_last_stage_update >= task.create_date + interval '2 seconds', FALSE
               ) AS has_stage_date
          FROM unlogged_task task
          JOIN project_task_type stage ON stage.id = task.stage_id
         WHERE NOT EXISTS (SELECT 1 FROM move WHERE move.task_id = task.id)
    ),
    past AS (
        -- a message is dated to the second: a change in the second of the creation would come before it.
        -- LEAST skips a NULL, and a task without a creation date gives its first stage none
        SELECT 'tracked_start' AS past_case, move.task_id, 0 AS position, NULL::integer AS previous_stage_id,
               move.old_stage_id AS stage_id, move.old_stage_name AS stage_name,
               CASE WHEN move.create_date IS NOT NULL THEN LEAST(move.create_date, move.date) END AS date,
               move.create_uid AS user_id, 'tracking' AS source
          FROM move
         WHERE move.position = 1
           AND move.old_stage_name IS NOT NULL
     UNION ALL
        SELECT 'tracked_move', move.task_id, move.position, move.old_stage_id,
               move.new_stage_id, move.new_stage_name, move.date,
               (SELECT min(author.id) FROM res_users author WHERE author.partner_id = move.author_id),
               'tracking'
          FROM move
     UNION ALL
        SELECT 'untracked_end', move.task_id, move.position + 1, NULL,
               stage.id, stage.name->>'en_US', move.date_last_stage_update, NULL, 'stage_date'
          FROM move
     LEFT JOIN project_task_type stage ON stage.id = move.current_stage_id
         WHERE move.position = move.move_count
           AND move.ends_elsewhere
           AND move.date_last_stage_update >= move.date
     UNION ALL
        SELECT 'stage_date', task.id, 0, NULL,
               task.stage_id, task.stage_name, task.date_last_stage_update, NULL, 'stage_date'
          FROM untracked_task task
         WHERE task.has_stage_date
     UNION ALL
        -- for a task with rows, only a creation before its first row
        SELECT 'creation', task.id, 0, NULL,
               task.stage_id, task.stage_name,
               CASE WHEN task.first_logged_date IS NULL OR task.create_date < task.first_logged_date
                    THEN task.create_date
               END,
               task.create_uid, 'creation'
          FROM untracked_task task
         WHERE NOT task.has_stage_date
    ),
    -- a row needs a date: a task or a message without one, as an import by SQL can leave, gives none
    dated_past AS (
        SELECT * FROM past WHERE date IS NOT NULL
    ),
    inserted AS (
        INSERT INTO project_task_stage_log
                    (task_id, previous_stage_id, stage_id, stage_name, date, user_id, source,
                     create_uid, create_date, write_uid, write_date)
             SELECT task_id, previous_stage_id, stage_id, stage_name, date, user_id, source,
                    %(uid)s, %(now)s, %(uid)s, %(now)s
               FROM dated_past
           ORDER BY task_id, position
    )
    SELECT past_case, count(*) FROM dated_past GROUP BY past_case
     UNION ALL
    SELECT 'tracked_task', count(DISTINCT task_id) FROM dated_past WHERE past_case = 'tracked_move'
     UNION ALL
    SELECT 'undated_end', count(*)
      FROM move
     WHERE position = move_count
       AND ends_elsewhere
       AND (date_last_stage_update >= date) IS NOT TRUE
     UNION ALL
    SELECT 'undated', count(*) FROM past WHERE date IS NULL
"""
# The label of the stage field in every language of the database.
STAGE_LABELS = """
    SELECT DISTINCT label.value
      FROM ir_model_fields field, jsonb_each_text(field.field_description) label
     WHERE field.model = 'project.task'
       AND field.name = 'stage_id'
"""
# The stages a task can be in, personal ones left out, in sequence order, with their names and projects.
STAGES = """
    SELECT stage.id,
           stage.name,
           ARRAY(SELECT rel.project_id FROM project_task_type_rel rel WHERE rel.type_id = stage.id)
      FROM project_task_type stage
     WHERE stage.user_id IS NULL
  ORDER BY stage.sequence, stage.id
"""

# PostgreSQL holds a NaN equal to itself, so IN finds it.
CLEAR_ESTIMATES_THAT_ARE_NOT_NUMBERS = """
    UPDATE project_task
       SET allocated_hours = 0
     WHERE allocated_hours IN ('NaN'::float8, 'Infinity'::float8, '-Infinity'::float8)
 RETURNING id
"""


def post_init_hook(env):
    """Give the projects and tasks of the database their keys: they were created without them. The tasks
    that exist also have a past to log, and an Estimate that core may have stored as a NaN or an infinity.
    """
    env["project.project"]._set_missing_keys()
    fill_stage_log(env)
    clear_estimates_that_are_not_numbers(env)


def fill_stage_log(env):
    """Log the past of the tasks the stage log does not cover, archived ones
    included, and return the figure of each case of PAST_CASES: the rows
    inserted, the tasks with tracked changes they belong to, and what was left
    out.

    The log covers a task from its first row on. A task without a row has its
    whole past to log; a task whose first row is recorded (source live) has
    the past before that row, and is then in the stage that row left, since a
    date the fill does not know: its last stage update is that of a later
    change. A task whose first row is from the past, written by this fill or
    on the 16.0 branch, is left alone.

    A task whose chatter tracked its stage gets the stage it was created in,
    which is where its first tracked change starts from, and one row per
    tracked change, as tracked: a change that does not start where the one
    before ended stays so. The first stage is dated at the creation of the
    task, or at the first tracked change when that is dated earlier. When the
    last change does not end at the stage the task is in now, the changes
    after it were not tracked, and that stage is logged at the task's last
    stage update, unless that date is missing or earlier than the last tracked
    change.

    Odoo 20 keeps the tracked values in the body of the tracking message
    only: the label of the field and the stage names, in the language of the
    user who changed the stage. A tracked name is the stage of the task when
    one of its names is that name, else the first stage of the task's project
    with that name, else the one stage of the database with it, else no stage,
    as for a stage deleted since. The row keeps the name as tracked.

    Any other task that is in a stage gets that stage alone: at its last stage
    update when that is 2 seconds or more after its creation, else at its
    creation and by its creator. The creation date is the start of the
    transaction that created the task, and the last stage update the clock
    when its stage was last written, its creation included. A task created 2
    seconds or more into a long transaction is thus logged at its last stage
    update and without a user, though its stage never changed.

    A row needs a date, and one before the first row of its task: a row
    without such a date is left out and counted.

    The rows are inserted by SQL and nothing is written on the tasks. A second
    run inserts nothing: the tasks it finds again are those whose past gave
    no row, and it counts what it left out again.
    """
    cr = env.cr
    env.flush_all()
    cr.execute(STAGE_LABELS)
    markers = {_get_label_marker(html.escape(label, quote=False)) for (label,) in cr.fetchall() if label}
    cr.execute(UNLOGGED_TASKS)
    end_stages = {row[0]: (row[1], row[4]) for row in cr.fetchall()}
    cr.execute(TRACKING_MESSAGES, {"markers": sorted(markers)})
    messages = cr.fetchall()
    resolve_stage = _get_stage_resolver(cr)
    columns = {name: [] for name in TRACKED_COLUMNS}
    for message_id, task_id, date, author_id, body in messages:
        tracked_names = _get_tracked_stage_names(body, markers)
        if not tracked_names:
            continue
        project_id, end_stage_id = end_stages[task_id]
        old_stage_name, new_stage_name = tracked_names
        columns["message_ids"].append(message_id)
        columns["task_ids"].append(task_id)
        columns["dates"].append(date)
        columns["author_ids"].append(author_id)
        columns["old_stage_ids"].append(resolve_stage(old_stage_name, project_id, end_stage_id))
        columns["new_stage_ids"].append(resolve_stage(new_stage_name, project_id, end_stage_id))
        columns["old_stage_names"].append(old_stage_name)
        columns["new_stage_names"].append(new_stage_name)
    cr.execute(FILL_STAGE_LOG, {**columns, "uid": env.uid, "now": cr.now()})
    counts = dict.fromkeys(PAST_CASES, 0)
    counts.update(cr.fetchall())
    _logger.info(
        "Stage log filled from the past: %s",
        ", ".join("%d %s" % (counts[past_case], label) for past_case, label in PAST_CASES.items()),
    )
    return counts


def _get_label_marker(escaped_label):
    return "<i>(%s)</i>" % escaped_label


def _get_tracked_stage_names(body, markers):
    """(old name, new name) of the stage change a tracking message body
    holds, None for no stage; None when it holds none. A label is compared
    escaped, as the body holds it; the names are given unescaped.
    """
    for old_value, new_value, escaped_label in TRACKED_VALUE.findall(body or ""):
        if _get_label_marker(escaped_label) in markers:
            return tuple(
                None if value == NO_TRACKED_VALUE else html.unescape(value) for value in (old_value, new_value)
            )
    return None


def _get_stage_resolver(cr):
    """Return a function giving the stage a tracked name stands for on a
    task, see fill_stage_log: (name, project id, end stage id) -> stage id.
    """
    cr.execute(STAGES)
    stage_ids_by_name = defaultdict(list)
    project_ids_by_stage = {}
    for stage_id, names, project_ids in cr.fetchall():
        project_ids_by_stage[stage_id] = set(project_ids)
        for name in set((names or {}).values()):
            stage_ids_by_name[name].append(stage_id)

    def resolve_stage(name, project_id, end_stage_id):
        stage_ids = stage_ids_by_name.get(name, []) if name else []
        if end_stage_id in stage_ids:
            return end_stage_id
        project_stage_ids = [stage_id for stage_id in stage_ids if project_id in project_ids_by_stage[stage_id]]
        if project_stage_ids:
            return project_stage_ids[0]
        return stage_ids[0] if len(stage_ids) == 1 else None

    return resolve_stage


def clear_estimates_that_are_not_numbers(env):
    """Set to zero the Estimate (allocated_hours) of every task that holds a
    NaN or an infinity, and return how many tasks changed.

    Core stores such hours, which this module refuses since 20.0.2.4.1: a
    task holding them could not be copied or recur, and the web client cannot
    load it. The hours are set by SQL, without tracking; the stored fields
    computed from them (the size, and the remaining hours of hr_timesheet) are
    recomputed through the ORM, which stamps the last update of those tasks.
    """
    env.flush_all()
    env.cr.execute(CLEAR_ESTIMATES_THAT_ARE_NOT_NUMBERS)
    tasks = env["project.task"].browse(row[0] for row in env.cr.fetchall())
    # the whole record: a value in the cache equal to the recomputed one would not be written
    tasks.invalidate_recordset()
    tasks.modified(["allocated_hours"])
    env.flush_all()
    _logger.info("Estimates that were not a number set to zero: %d tasks", len(tasks))
    return len(tasks)


def take_over_module(cr, former_module, module):
    """Give module what former_module owns in this database, and set former_module uninstalled: its code
    is in module now. Runs before the data files of module load, so they update the records they name.

    The stored extension views of former_module are blanked, as 0.0.0/pre-migration.py blanks those of
    project_ai_driven: the update rewrites them, and until then they would extend views blanked already.
    """
    cr.execute(
        "SELECT id FROM ir_module_module WHERE name = %s AND state NOT IN ('uninstalled', 'uninstallable')",
        [former_module],
    )
    if not cr.rowcount:
        return
    former_id = cr.fetchone()[0]
    cr.execute("SELECT id FROM ir_module_module WHERE name = %s", [module])
    module_id = cr.fetchone()[0]
    cr.execute(
        """
        UPDATE ir_ui_view
           SET arch_db = jsonb_build_object('en_US', '<data/>'),
               arch_fs = NULL
          FROM ir_model_data imd
         WHERE imd.model = 'ir.ui.view'
           AND imd.res_id = ir_ui_view.id
           AND imd.module = %s
           AND ir_ui_view.mode = 'extension'
        """,
        [former_module],
    )
    # both modules name the models and the fields both extend: module keeps its own names for them
    for table, column, former, heir in (
        ("ir_model_data", "module", former_module, module),
        ("ir_model_constraint", "module", former_id, module_id),
        ("ir_model_relation", "module", former_id, module_id),
    ):
        cr.execute(
            f"""
            DELETE FROM {table} former
                  USING {table} kept
                  WHERE former.{column} = %s AND kept.{column} = %s AND kept.name = former.name
            """,
            [former, heir],
        )
        cr.execute(f"UPDATE {table} SET {column} = %s WHERE {column} = %s", [heir, former])
    cr.execute("UPDATE ir_module_module SET state = 'uninstalled', latest_version = NULL WHERE id = %s", [former_id])
    _logger.info("%s took over the records of %s", module, former_module)
