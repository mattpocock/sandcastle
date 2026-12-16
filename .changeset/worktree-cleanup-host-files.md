---
"@ai-hero/sandcastle": patch
---

Security: fixes a case where a sandboxed agent could cause Sandcastle to modify or delete host files outside the sandbox (`docker()`, `podman()`, `bwrap()`, `seatbelt()`, custom bind-mount providers). Upgrade.
