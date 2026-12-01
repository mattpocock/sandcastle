---
"@ai-hero/sandcastle": patch
---

The `.git/commondir` that Sandcastle creates in the main repo, so it can mount it read-only in bind-mount worktree mode, now holds `./` instead of `.`. libgit2 resolves a bare `.` against the process's working directory, so tools built on it (pygit2, git2-rs and others) failed to open the main checkout with "Repository not found at .". A `commondir` holding just `.`, written by an earlier version of Sandcastle, is rewritten as `./` the next time a sandbox starts; any other contents are left alone. Thanks to @CallumKerson for the report.
