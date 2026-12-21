---
"@ai-hero/sandcastle": patch
---

On Windows, `copyToWorktree` no longer fails every path with `CopyToWorktreeError: spawn cp ENOENT`. It copied with `cp`, which Windows doesn't have; there it now copies with Node's `fs.cp` instead, with the same behaviour: missing paths are skipped, a directory is merged into one that already exists in the worktree, missing parent directories are created, and `timeouts.copyToWorktreeMs` still stops the copy. macOS and Linux still use `cp` with copy-on-write (#876).
