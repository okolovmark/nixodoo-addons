from dataclasses import dataclass, field

# The settings a mode with a settings_prefix reads under its own prefix, with its defaults.
MODE_SETTINGS = (
    "claude_models",
    "claude_effort",
    "claude_max_tokens",
    "claude_timeout_seconds",
    "claude_max_tool_rounds",
    "claude_tool_budget_seconds",
)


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
    of its own. Without `fallback` only the first model is asked, and an
    unanswered question may be retried.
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
