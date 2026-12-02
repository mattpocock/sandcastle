---
"@ai-hero/sandcastle": minor
---

`opencode()` takes `config`: any key of OpenCode's `opencode.json` as a typed object, such as `permission`, `agent` (with each agent's `steps` cap) or `mcp`. Its type, `OpenCodeConfig` (exported), is generated from `@opencode-ai/sdk` 1.19.6 (OpenCode 1.19.6), so your editor completes and checks every key. Sandcastle sends it as JSON in `OPENCODE_CONFIG_CONTENT`, which OpenCode deep-merges over the repo's own `opencode.json`. Passing both `config` and `env.OPENCODE_CONFIG_CONTENT` throws.
