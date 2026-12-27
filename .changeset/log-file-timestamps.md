---
"@ai-hero/sandcastle": minor
---

The `file` logging option takes `timestamps: true`, which starts every line of the run log with a UTC ISO-8601 timestamp (`new Date().toISOString()`), so you can tell when each line was written and how long each step took. A line the agent streams in several chunks is stamped once, when its first chunk is written. It works with `run()`, `createSandbox()` and `createWorktree()` runs, and with `verbose: true`. It defaults to `false`, and without it the run log is unchanged; terminal output is unaffected (#935).
