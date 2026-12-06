---
"@ai-hero/sandcastle": patch
---

With the merge-to-head branch strategy, `RunResult.commits` lists only the agent's commits, even when the host's branch gains commits while the agent runs. It used to also list those host commits and the merge commit.
