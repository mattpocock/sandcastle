---
"@ai-hero/sandcastle": patch
---

Under the `head` branch strategy, a container sandbox (`docker()`, `podman()`) no longer mounts the repo's `.git` a second time at its host path: the repo mount already carries it. The same `.git` at two paths made Claude Code hang at startup on Docker 29.4.3, so `run()` never got past "Agent started" (#868). When the repo is a linked worktree, the main repo's `.git` is still mounted where its `.git` file points.
