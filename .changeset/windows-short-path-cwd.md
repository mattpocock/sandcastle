---
"@ai-hero/sandcastle": patch
---

On Windows, a `cwd` spelled with an 8.3 short name (`C:\Users\RUNNER~1\...`, as the GitHub Actions runner's temp dir is) now names the same repo and worktrees as its long name. Before, creating a worktree from the short spelling could delete another live worktree under `.sandcastle/worktrees/`, with its uncommitted files, as if it were left behind; it also refused to reuse a branch's own worktree, and refused to run git in a worktree it had just made ("Refusing to run git on the host"). Sandcastle now resolves host paths to their long names, as git prints them, so a worktree's path is always the long spelling, and so is the directory a Claude Code session is stored and resumed under.
