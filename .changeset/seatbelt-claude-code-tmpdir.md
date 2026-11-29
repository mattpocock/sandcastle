---
"@ai-hero/sandcastle": patch
---

`seatbelt()` now sets `CLAUDE_CODE_TMPDIR` to its private temp dir, so `claudeCode()` no longer exits on its first run with `EPERM: operation not permitted, open '/tmp/claude-<uid>'`. Claude Code ignores `TMPDIR`, and Seatbelt's profile doesn't let it write `/tmp`. A `CLAUDE_CODE_TMPDIR` set in the agent's, the provider's or `.sandcastle/.env`'s env still wins. Thanks to @andi for the report and the workaround.
