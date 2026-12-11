{
    "name": "Project Member Access",
    "summary": "Public and Private projects whose members read and change them by role",
    "version": "16.0.1.1.0",
    "category": "Services/Project",
    "author": "Mark Okolov",
    "website": "https://github.com/okolovmark/nixodoo-addons",
    "license": "LGPL-3",
    "depends": ["project_ai_driven"],
    "data": [
        "security/ir.model.access.csv",
        "security/project_member_access_security.xml",
        "views/project_project_views.xml",
    ],
    "installable": False,
}
