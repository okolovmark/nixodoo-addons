{
    "name": "Project Decision Records",
    "summary": "Decision records of a project, numbered by its key, accepted, superseded and retired forward only",
    "version": "18.0.1.1.0",
    "category": "Services/Project",
    "author": "Mark Okolov",
    "website": "https://github.com/okolovmark/nixodoo-addons",
    "license": "LGPL-3",
    "depends": ["project_ai_driven"],
    "data": [
        "security/ir.model.access.csv",
        "wizards/project_decision_record_supersede_views.xml",
        "views/project_decision_record_views.xml",
        "views/project_task_views.xml",
        "views/project_project_views.xml",
    ],
    "installable": False,
}
