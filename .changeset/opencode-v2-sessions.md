---
"@ai-hero/sandcastle": patch
---

Session capture and resume now work with OpenCode v2 (`@opencode/cli`). v2 moved `opencode export` and `opencode import` under `opencode session`, so capture failed after a successful run. Sandcastle now checks `opencode --version` in the sandbox and runs `opencode session export` / `opencode session import` with `--standalone` on v2, and the old commands on v1.
