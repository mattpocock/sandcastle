---
"@ai-hero/sandcastle": minor
---

`timeouts.promptExpansionMs` sets how long each shell expression of a prompt template may run (default 30 seconds, as before). A shell expression that needs longer, such as one that waits out a rate limit, used to fail the run with `PromptExpansionTimeoutError` and the limit could not be raised. Past the configured limit it still fails fast with that error, whose `timeoutMs` is now the configured value. `run()`, `interactive()`, `createSandbox()` and `createWorktree()` all take it, and a zero, negative or `NaN` value is rejected at entry like the other `timeouts` keys.
