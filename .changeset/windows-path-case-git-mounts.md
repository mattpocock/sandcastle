---
"@ai-hero/sandcastle": patch
---

On Windows, a sandbox on a new worktree no longer fails to start with Docker's "too many colons" error when the repo path is spelled in a different case from git's, such as the lowercase drive letter (`c:\repo`) VS Code's terminal gives. The repo's `.git` directory is now recognised whatever its case, and mounted where the sandbox expects it.
