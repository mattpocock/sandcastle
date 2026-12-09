---
"@ai-hero/sandcastle": patch
---

`AgentError` now lists the commits the run made before the agent failed, as `commits`. An agent can commit and then have its stream report an error (pi exits 0 after a dropped connection, for example); the work was on the branch, but the error didn't say so. `AgentError` is now exported, so `error instanceof AgentError` matches it. A failed merge-to-head run still skips the merge, so your current branch is unchanged.
