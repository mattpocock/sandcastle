---
"@ai-hero/sandcastle": patch
---

A `run()` whose agent finished no longer rejects when git then fails to remove its worktree (for example, a worktree locked with `git worktree lock`). It resolves with its output, commits and session as usual, keeps the worktree, prints why, and sets `preservedWorktreePath`. A failed run in the same spot now rejects with its own error, carrying `preservedWorktreePath`.
