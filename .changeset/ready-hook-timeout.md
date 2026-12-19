---
"@ai-hero/sandcastle": patch
---

`createSandbox()` and `worktree.createSandbox()` now honor `timeoutMs` on sandbox `onSandboxReady` hooks. A hung hook fails setup with `HookTimeoutError` and closes the sandbox. For setup commands that need more than the default 60 seconds, set a longer timeout on the hook.

If setup fails on a reused worktree, Sandcastle now keeps any uncommitted changes.
