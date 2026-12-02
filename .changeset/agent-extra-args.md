---
"@ai-hero/sandcastle": minor
---

Every agent provider takes `extraArgs`: more CLI arguments for the agent's non-interactive command, as an array or a function Sandcastle calls each time it starts the agent. Each argument is shell-quoted and added after Sandcastle's own flags (before `--` and the prompt for `cursor()` and `opencode()`). `claudeCode()` also takes `maxBudgetUsd` and `maxTurns`, which map to Claude Code's `--max-budget-usd` and `--max-turns`.
