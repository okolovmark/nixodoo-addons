---
state: accepted
date: 2026-12-01
areas: [odoo]
---
# Another module adds a mode of the AI Assistant, and its tools write only its own drafts

Status: accepted (2026-12-01)

The AI Assistant had two ways of asking, Ask AI on a record and the app, and both were written into its engine: their prompts in one constant, their tool sets chosen by name in the tools model. A module that wanted an assistant of its own kind, with its own prompt, tools, users and model, could only override those internals, and would break on the next change to them.

**The decision.** A mode is a way of asking that another module adds through `ai.assistant.engine._assistant_modes`, an `AssistantMode` of its own next to `super()`'s: its prompt after the shared system prompt, the group a user needs on top of *AI Assistant*, a tools model of its own (definitions, calls, a context text), Anthropic's server tools, the file types and size a question may attach, a settings prefix that gives it its own Claude models, breaker and incident check, and whether it may fall back to the next model. The app opens in a mode from that module's menu, lists the mode's conversations only, takes a file in the composer when the mode reads files, and shows the mode's draft beside the thread. A mode without fallback asks its first model only and offers *Retry* on a question it left unanswered.

**What a mode may write.** A mode's tools run as the employee, in a savepoint of the answer job that is always rolled back. They write only the mode's own draft records, through a cursor of their own, as the app's report tool saves an AI report; never a business record. A record the draft leads to is written by the module's own code when a person acts on the draft. So the assistant itself still changes no record: text injected into a file, a document or a web page the model reads can spoil a draft that a person reviews, never write a record.

Rejected: a holder overriding the engine's prompt constant and tool checks. Every change to them breaks the holder, and a second mode doubles the overrides.

Rejected: a chat application per module. Each would rebuild the conversation, the answer job, the review queue, the costs and the breaker the AI Assistant already has.

Rejected: tools that write business records behind a confirmation in the chat. What is written would be the model's call, and the confirmation a click on text the model composed.

**Consequences.**

- `record` and `app` are the AI Assistant's own two modes; a mode's key is kept on its conversations and questions, and a question whose mode is no longer installed, or whose asker lost the mode's group, is refused naming it.
- A mode with its own settings prefix has its own models, limits, breaker and incident check; without one it asks with the AI Assistant's settings, on its breaker.
- The documents and images one answer's tools return are counted across its tool calls, from zero for a model that starts over, and held to: 24 MiB of base64; PDF pages by the context window, 200 when every model of the question's chain runs a 1M-token context and 50 otherwise; the API's images per request, 600 and 100 by the same rule; no image wider or taller than 8000 px, and none past 3000 px in a request of more than 20 images. A result past any of them, or with an image in a form the API does not take (it takes a JPEG, PNG, GIF or WebP in base64, of the format its media type names), is an error result the model reads, and never reaches the API.

Reversal cost: low for the extension point, which only adds; a mode built on it goes with it.
