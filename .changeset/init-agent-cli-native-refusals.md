---
"@ai-hero/sandcastle": patch
---

`sandcastle init` with `--sandbox bwrap` or `--sandbox seatbelt` now warns that the agent CLI is missing when the only copy on your PATH is one the sandbox won't run: under `/mnt` or `/run/WSL` (bwrap() on WSL2), in your home dir or one of its ancestors, or a symlink into one of those. Before, init said nothing and the first session failed inside the sandbox.
