{
    "name": "Project Timesheet Systray",
    "summary": "A timesheet timer in the header: start and stop it on your open tasks",
    "version": "18.0.1.0.7",
    "category": "Services/Project",
    "author": "Mark Okolov",
    "website": "https://github.com/okolovmark/nixodoo-addons",
    "license": "AGPL-3",
    "depends": ["project_ai_driven", "project_timesheet_time_control"],
    "data": ["views/hr_timesheet_switch_views.xml"],
    "assets": {
        "web.assets_backend": [
            "project_timesheet_systray/static/src/**/*",
        ],
        "web.assets_unit_tests": [
            "project_timesheet_systray/static/tests/**/*.test.js",
        ],
    },
    "installable": False,
}
