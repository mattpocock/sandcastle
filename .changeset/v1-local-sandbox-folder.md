---
"@ai-hero/sandcastle": patch
---

Security: fixes a case where a sandboxed agent could cause Sandcastle to modify or delete host files outside the sandbox (`bwrap()` and `seatbelt()` in `@ai-hero/sandcastle/v1`). Upgrade.
