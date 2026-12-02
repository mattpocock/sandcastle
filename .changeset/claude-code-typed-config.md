---
"@ai-hero/sandcastle": minor
---

`claudeCode()` takes `config`: any key of Claude Code's `settings.json` as a typed object, such as `permissions` or `hooks`. Its type, `ClaudeCodeConfig` (exported), is generated from `interface Settings` in `@anthropic-ai/claude-agent-sdk` 0.3.334 (Claude Code 2.1.334), and keeps upstream's index signature so newer keys still type-check. It rejects the keys Sandcastle sets from its own options (`model`, `effortLevel`, `env`, `permissions.defaultMode`: use the model argument, `effort`, `env` and `permissionMode`), and throws if one is set anyway. It reaches every print command (each iteration, `resume()` and `fork()`) as Claude Code's `--settings '<json>'`, after Sandcastle's own flags and before `extraArgs`; Claude Code merges it over the user's and the project's settings. A `--settings` in `extraArgs` replaces it wholesale.
