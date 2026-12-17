---
"@ai-hero/sandcastle": patch
---

Security: fixes a case where a sandboxed agent could cause Sandcastle to modify host files outside the sandbox (session capture for `claudeCode`, `codex`, `copilot`, `cursor`, `opencode`, `pi` and `vibe`). Upgrade.
