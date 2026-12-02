---
"@ai-hero/sandcastle": minor
---

v1 (`@ai-hero/sandcastle/v1`): every agent takes `extraArgs`, a list of more CLI arguments for the agent's command, each shell-quoted and added after Sandcastle's own flags. `claudeCode()` also takes `maxBudgetUsd` and `maxTurns`, which cap each session with Claude Code's `--max-budget-usd` and `--max-turns`. Options an agent rejects throw when you make the agent, not once its session starts.
