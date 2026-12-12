{
    "name": "Project Team Dashboard",
    "summary": "A Team Dashboard of workload cards, a multi-project Gantt chart with dependency lags and baselines, a Backlog list, and planned dates that roll up from sub-tasks",
    "version": "17.0.1.2.8",
    "category": "Services/Project",
    "author": "Mark Okolov",
    "website": "https://github.com/okolovmark/nixodoo-addons",
    "license": "LGPL-3",
    "depends": ["hr_timesheet", "project_ai_driven"],
    "data": [
        "security/ir.model.access.csv",
        "security/project_team_dashboard_security.xml",
        "views/res_users_views.xml",
        "views/project_task_views.xml",
        "views/project_task_backlog_views.xml",
    ],
    "assets": {
        "web.assets_backend": [
            "project_team_dashboard/static/src/**/*.js",
            "project_team_dashboard/static/src/**/*.xml",
            "project_team_dashboard/static/src/**/*.css",
        ],
        "web.qunit_suite_tests": [
            "project_team_dashboard/static/lib/vis-timeline/vis-timeline-graph2d.js",
            "project_team_dashboard/static/tests/helpers.js",
            "project_team_dashboard/static/tests/*_fixtures.js",
            "project_team_dashboard/static/tests/desktop/**/*.js",
        ],
        "web.qunit_mobile_suite_tests": [
            "project_team_dashboard/static/lib/vis-timeline/vis-timeline-graph2d.js",
            "project_team_dashboard/static/tests/helpers.js",
            "project_team_dashboard/static/tests/*_fixtures.js",
            "project_team_dashboard/static/tests/mobile/**/*.js",
        ],
    },
    "post_init_hook": "post_init_hook",
    "installable": False,
}
