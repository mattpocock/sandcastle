---
"@ai-hero/sandcastle": patch
---

`createSandbox()` and `worktree.createSandbox()` now honour each `onSandboxReady` hook's `timeoutMs`, as `run()` does: a hook that runs past it (60 s by default) is killed, the sandbox that just started is closed, and the call rejects with the same timeout error `run()` gives. A hung setup command, such as a stuck `npm install`, used to block sandbox creation forever. A sandbox hook that times out in `run()` is now killed too, where it used to run on until the sandbox closed. When the failed `createSandbox()` had reopened a worktree with uncommitted changes, that worktree is now kept instead of removed. Host `onSandboxReady` hooks now run in parallel there too, as in `run()` (#907).
