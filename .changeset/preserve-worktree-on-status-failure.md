---
"@ai-hero/sandcastle": patch
---

Preserve the worktree when the status check fails. Cleanup after `run()`, `interactive()`, `Sandbox.close()` and `Worktree.close()` used to treat a worktree as clean when `git status` failed, and removed it. Now it keeps the worktree, its uncommitted changes and (for merge-to-head) its temp branch, warns with git's error and the path, and returns the path as `preservedWorktreePath`.
