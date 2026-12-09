---
"@ai-hero/sandcastle": minor
---

A Claude Code session that stops at `maxTurns` or `maxBudgetUsd` no longer fails the run. Claude Code exits with code 1 at either limit, and `run()` used to reject with an `AgentError`. Now the iteration ends without the completion signal, its commits stay on the branch, and the next iteration starts in a fresh context, up to `maxIterations`. A completion signal output before the limit still ends the run, and any other non-zero exit still fails it.

Each `IterationResult` now has a `stopReason`: `"completion-signal"`, `"max-turns"`, `"max-budget"` or `"exited"`. A Claude Code failure whose final result is `null` now names Claude Code's `errors` in the `AgentError` message, in place of the raw stream line.
