---
"@ai-hero/sandcastle": patch
---

When a clean worktree is reused and `git fetch` stalls, Sandcastle stops the fetch, warns that the branch may be behind origin, and reuses the worktree with its local commits intact. Previously the stalled refresh could time out the entire run.
