---
"@ai-hero/sandcastle": patch
---

`bwrap()` no longer fails to run commands once another worktree of the same repo is removed (a sibling run finishing, say) with `bwrap: Can't find source path <repo>/.git/worktrees/<other>`. The read-only mounts that guard other worktrees' git files are now optional: `bwrap()` skips one whose path has gone, and every bind-mount provider drops one that is gone by the time the sandbox starts. The sandbox's own worktree's git files stay required. A custom bind-mount provider sees these as `optional: true` in `BindMountCreateOptions.mounts`.
