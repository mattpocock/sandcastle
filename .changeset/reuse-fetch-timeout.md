---
"@ai-hero/sandcastle": patch
---

A reused worktree's `git fetch` from `origin` now has its own time limit: a third of `timeouts.worktreeCreationMs`, at most 10 s. An origin that accepts the connection and never answers (a dropped VPN, a stalled proxy) used to hang the fetch until worktree creation failed with `WorktreeTimeoutError`. Now git, and anything it started, is stopped when the limit runs out, and the worktree is reused as it is, with the usual warning that it may be behind `origin/<branch>` (#1876).
