{
    "name": "AI Claude",
    "summary": "Answer an assistant's questions through the Claude Messages API, and review its AI conversations",
    "description": """
The Claude layer an Odoo assistant answers through: a chain of Claude models
asked in order with a tool loop, a circuit breaker and an incident check per
assistant, the cost of each call (web searches included), and the AI
conversation record administrators review. A caller may give its own models,
limits and breaker for one chain.
""",
    "version": "16.0.1.1.0",
    "category": "Productivity",
    "author": "Mark Okolov",
    "website": "https://github.com/okolovmark/nixodoo-addons",
    "license": "LGPL-3",
    "depends": ["mail"],
    "external_dependencies": {"python": ["anthropic", "httpx2"]},
    "data": [
        "security/ir.model.access.csv",
        "views/ai_conversation_views.xml",
    ],
    "pre_init_hook": "pre_init_hook",
    "installable": False,
}
