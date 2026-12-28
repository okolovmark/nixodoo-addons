{
    "name": "Project AI-driven",
    "summary": "Task attributes, Actual Hours and an Estimate Coefficient from them, a checklist, test cases, holdout scenarios with their results and judge runs, a stage log, note categories, images as attachments and a Markdown brief for every task; keys of projects and their tasks; question rows, pull requests, sessions and stage rules for AI-driven projects; Public and Private projects whose members read and change them by role",
    "version": "20.0.2.34.1",
    "category": "Services/Project",
    "author": "Mark Okolov",
    "website": "https://github.com/okolovmark/nixodoo-addons",
    "license": "LGPL-3",
    "depends": ["project"],
    "data": [
        "security/ir.access.csv",
        "data/mail_message_subtype_data.xml",
        "views/project_ai_driven_menus.xml",
        "views/project_task_checklist_item_views.xml",
        "views/project_task_testcase_views.xml",
        "views/project_holdout_views.xml",
        "views/project_pull_request_views.xml",
        "views/ir_module_module_views.xml",
        "views/project_task_views.xml",
        "views/project_project_views.xml",
        "views/project_project_member_access_views.xml",
        "views/project_task_member_access_views.xml",
        "views/mail_message_views.xml",
    ],
    "assets": {
        "web.assets_backend": [
            "project_ai_driven/static/src/css/project_ai_driven.css",
            "project_ai_driven/static/src/header_item/**/*",
        ],
        "project.webclient": [
            "project_ai_driven/static/src/project_sharing/**/*",
        ],
        "web.assets_tests": [
            "project_ai_driven/static/tests/tours/*.js",
        ],
    },
    "post_init_hook": "post_init_hook",
}
