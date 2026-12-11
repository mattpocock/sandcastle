---
"@ai-hero/sandcastle": patch
---

`bwrap()` and `seatbelt()` accept `~` in a mount's `sandboxPath`: it resolves against the host's home, so `{ hostPath: "~/.cache", sandboxPath: "~/.cache" }` mounts at the host's `~/.cache` instead of throwing.
