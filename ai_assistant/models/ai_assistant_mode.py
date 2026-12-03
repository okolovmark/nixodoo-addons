from dataclasses import dataclass, field

# The settings a mode with a settings_prefix reads under its own prefix, by the `_claude_chain` keyword each sets.
MODE_SETTINGS = {
    "claude_models": "models",
    "claude_effort": "effort",
    "claude_max_tokens": "max_tokens",
    "claude_timeout_seconds": "timeout",
    "claude_max_tool_rounds": "max_tool_rounds",
    "claude_tool_budget_seconds": "tool_budget_seconds",
}


@dataclass(frozen=True)
class AssistantMode:
    """One way of asking the AI Assistant, as `ai.assistant.engine._assistant_modes` lists it.

    `prompt` follows the shared system prompt. `group` is the xmlid of the
    group a user needs on top of the AI Assistant's. The tools are the read
    tools with `read_tools`, the AI report tools with `report_tools`, those of
    `tools_model` (`_ai_tool_definitions`, `_ai_tool_call`,
    `_ai_mode_prepare`) and `server_tools`, Anthropic's own tool dicts, which
    the API runs. `file_types` are the lower-case extensions a question may
    attach, up to `max_file_bytes`. With `settings_prefix` the MODE_SETTINGS
    are read under that prefix, with `defaults`, and the mode keeps a breaker
    and an incident watch of its own. Without `fallback` only the first model
    is asked, and an unanswered question may be retried.

    A new chat in the mode shows `intro`, one line on what the mode does, its
    `steps` numbered and its `examples`, questions the employee may pick into
    the composer. Without an intro it shows the mode's label alone.

    `_ai_mode_prepare` and `_ai_tool_call` run as the employee in a savepoint
    of the answer job that is always rolled back: the env they are handed
    writes nothing, its queries stop past the AI Assistant's tool_seconds,
    and its snapshot is as old as the job. `_ai_mode_prepare` gets the
    exchange in that env, and the employee may not read
    `ai.assistant.exchange`: it reads the question and its file with
    `.sudo()`, as a tool does with the exchange of `ai_assistant_exchange_id`
    in its context. They read and write their draft through a cursor of
    their own that commits (`env.registry.cursor()`), `_ai_set_draft`
    included. In test mode that cursor shares the test's connection and is
    rolled back with the savepoint, so a mode module tests its draft-writing
    tools by calling `_ai_tool_call` directly, or patches `_tool_scope`.
    """

    key: str
    label: str
    prompt: str
    group: str | None = None
    read_tools: bool = True
    report_tools: bool = False
    tools_model: str | None = None
    server_tools: tuple = ()
    file_types: tuple = ()
    max_file_bytes: int = 0
    settings_prefix: str | None = None
    defaults: dict = field(default_factory=dict)
    fallback: bool = True
    intro: str = ""
    steps: tuple = ()
    examples: tuple = ()
