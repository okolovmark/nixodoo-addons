-- holdout scenarios stay in production only; a dump older than this module's update has no holdout tables
DO $$
BEGIN
    IF to_regclass('project_holdout_result') IS NOT NULL THEN
        DELETE FROM project_holdout_result;
        DELETE FROM ir_attachment WHERE res_model = 'project.holdout.result';
    END IF;
    IF to_regclass('project_holdout_scenario') IS NOT NULL THEN
        DELETE FROM project_holdout_scenario;
        DELETE FROM ir_attachment WHERE res_model = 'project.holdout.scenario';
    END IF;
END $$;
