---
"@ai-hero/sandcastle": patch
---

A branch's worktree now belongs to one run at a time. Two runs that opened the same branch used to share one worktree, and the first run's clean `close()` then deleted it under the second (#1923). Now `run()`, `interactive()`, `createSandbox()` and `createWorktree()` take a lock in `.sandcastle/locks/` when they open a branch's worktree, and a second open while it is held, from this process or another, fails at once with "Worktree is in use by process <PID>". The lock is released when the run ends or the handle is closed, whether the worktree is removed or kept. A lock left by a process that has died is cleared, and the open goes ahead. `sandcastle init` now git-ignores `.sandcastle/locks/`.
