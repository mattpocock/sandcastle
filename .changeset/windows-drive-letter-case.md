---
"@ai-hero/sandcastle": patch
---

On Windows, Sandcastle no longer deletes a live worktree when it starts from a repo path with a lowercase drive letter (`c:\repo`, which cmd.exe's `cd /d c:\repo` gives you). `git worktree list` prints the drive letter upper case, so the cleanup that runs at the start of `run()`, `createSandbox()`, `interactive()` and `createWorktree()` failed to match the live worktrees of other runs, took them for leftovers and removed them. Drive letters now compare case-insensitively, which also fixes reusing a branch's worktree from such a path. Thanks to @0x2AI for the report, the repro and the fix.
