{
    "name": "Release Notes - Web Responsive",
    "version": "20.0.1.0.0",
    "summary": "Announces new release notes in the apps menu of web_responsive",
    "category": "Productivity",
    "website": "https://github.com/okolovmark/nixodoo-addons",
    "author": "Mark Okolov",
    "license": "LGPL-3",
    "depends": ["release_notes", "web_responsive"],
    "assets": {
        "web.assets_backend": [
            "release_notes_web_responsive/static/src/**/*",
        ],
        "web.assets_tests": [
            "release_notes_web_responsive/static/tests/tours/*.js",
        ],
    },
    "auto_install": True,
}
