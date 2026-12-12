---
"@ai-hero/sandcastle": minor
---

`createSandbox()` takes `branchStrategy: { type: "head" }` with a bind-mount sandbox provider or `noSandbox()`, as `run()` does. The sandbox works directly in `cwd`, which can be a linked git worktree you created: no worktree or branch is created, and commits land on the branch `cwd` has checked out. `close()` stops the sandbox and never removes or resets `cwd`. Isolated sandbox providers, `branch`, `baseBranch` and `copyToWorktree` are rejected under head. The options type is the new `CreateHeadSandboxOptions`; calls that pass `branch` work as before.
