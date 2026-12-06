---
"@ai-hero/sandcastle": patch
---

When a reused worktree can't be fast-forwarded from `origin`, Sandcastle now says why. A fetch that fails on the network, on authentication or on a bad remote URL is a warning that carries git's error and says the worktree may be behind `origin/<branch>`. So is a branch that has diverged from `origin`. A repo with no `origin`, and a branch not pushed yet, stay plain log lines, each saying which it was. The worktree is still reused as before, so offline runs keep working.
