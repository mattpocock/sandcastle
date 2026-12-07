---
"@ai-hero/sandcastle": patch
---

Bump the default Claude Code model from `claude-opus-4-8` to `claude-opus-5-5`. The new default applies to the `DEFAULT_MODEL` constant, the `claude-code` agent entry surfaced by `sandcastle init`, and the scaffolded templates (`blank`, `parallel-planner`, `parallel-planner-with-review`, and the `simple-loop` comment). Passing an explicit model to `claudeCode(...)` is unaffected.
