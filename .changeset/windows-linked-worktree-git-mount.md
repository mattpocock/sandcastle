---
"@ai-hero/sandcastle": patch
---

Fix Docker on Windows failing with "too many colons" when started from a linked git worktree (one whose `.git` is a file). A sandbox on a new worktree also mounted the host's own `.git` file, at its Windows path, which Docker rejects. That mount is now left out in `run()`, `createSandbox()`, `interactive()` and `createWorktree()`; the sandbox never needed it.
