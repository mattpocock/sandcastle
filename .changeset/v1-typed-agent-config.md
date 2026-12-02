---
"@ai-hero/sandcastle": minor
---

v1 (`@ai-hero/sandcastle/v1`): `codex()`, `claudeCode()` and `opencode()` take `config`, the agent's own configuration as a typed object, generated from its published schema. The types (`CodexConfig`, `ClaudeCodeConfig`, `OpenCodeConfig`) are exported. A key that duplicates one of the agent's own options, such as the model, is a type error, and throws when you make the agent.
