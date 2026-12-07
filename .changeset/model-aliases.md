---
"@ai-hero/sandcastle": patch
---

`sandcastle init` and the docs now name Claude models by alias rather than by dated model ID, so they keep up with new Anthropic releases. For Claude Code, init writes `opus` (and the templates use `sonnet` and `haiku`). For Pi, init writes `anthropic/sonnet`, which Pi resolves to the newest Sonnet in its model catalog. GitHub Copilot CLI accepts no aliases, so init's Copilot default moves from `claude-sonnet-4.5`, which Copilot no longer serves, to `claude-sonnet-5.5`. Passing an explicit model is unaffected.
