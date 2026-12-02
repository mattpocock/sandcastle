---
"@ai-hero/sandcastle": patch
---

Bring three agent option value lists up to date with their CLIs:

- `claudeCode`'s `permissionMode` accepts `"manual"` (Claude Code 2.1.334 lists it; older builds such as 2.1.100 reject it).
- `pi`'s `thinking` accepts `"max"` (pi 1.x; pi 0.73.1 warns and falls back to its default).
- `copilot`'s `effort` accepts `"none"`, `"minimal"`, `"xhigh"` and `"max"` as well as `"low"`, `"medium"` and `"high"`, and is now passed as `--reasoning-effort`. Current Copilot keeps `--effort` only as a hidden alias; both spellings have parsed since Copilot 1.0.10. The newer levels need a newer Copilot (`none` and `max` from 1.0.60, `minimal` from 1.0.80), and which ones work depends on the model.
