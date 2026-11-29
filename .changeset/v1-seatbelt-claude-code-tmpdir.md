---
"@ai-hero/sandcastle": patch
---

v1's `seatbelt()` now sets `CLAUDE_CODE_TMPDIR` to the sandbox's own tmp, so a Claude Code session no longer exits with `EPERM: operation not permitted, mkdir '/tmp/claude-<uid>'`. The sandbox's or a command's own `CLAUDE_CODE_TMPDIR` still wins. Thanks to @andi for the report.
