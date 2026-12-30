---
"@ai-hero/sandcastle": patch
---

Under `bwrap()` and `seatbelt()`, a `mounts` entry written with a tilde on both sides, such as `{ hostPath: "~/.cache", sandboxPath: "~/.cache" }`, is now accepted and mounts the path at itself. The `sandboxPath` tilde used to expand to the sandbox's private home (`/home/agent`), so the natural identity form always threw. Container providers (`docker()`, `podman()`) still expand a `sandboxPath` tilde to `/home/agent`.
