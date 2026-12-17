---
"@ai-hero/sandcastle": patch
---

Security: fixes a case where a sandboxed agent could cause Sandcastle to read, modify or create host files outside the sandbox (`bwrap()`, `seatbelt()`). Upgrade.
