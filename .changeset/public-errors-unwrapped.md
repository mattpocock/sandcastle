---
"@ai-hero/sandcastle": patch
---

`run()`, `interactive()`, `createSandbox()` and `createWorktree()` (and the methods on the handles they return) now reject with Sandcastle's own error, not one wrapped in Effect's `FiberFailure`. So `err instanceof CwdError` and `err instanceof SyncOutPathError` now work. Before, they were always false.
