---
"@ai-hero/sandcastle": minor
---

`timeouts.worktreeCreationMs` sets how long creating the worktree may take (default 30 seconds, as before). Creating a worktree checks out the whole source branch, which can take longer than 30 seconds on a slow disk or in a repo with large files, and until now the limit could not be raised. It also bounds the prune of stale worktrees that runs first. `run()`, `interactive()`, `createSandbox()` and `createWorktree()` all take it.
