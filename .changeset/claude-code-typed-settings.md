---
"@ai-hero/sandcastle": minor
---

`claudeCode()` takes `settings`: any key of Claude Code's `settings.json` as a typed object, such as `permissions`, `hooks` or `env`. Its type, `ClaudeCodeSettings` (exported), is generated from `interface Settings` in `@anthropic-ai/claude-agent-sdk` 0.3.334 (Claude Code 2.1.334), and keeps upstream's index signature so newer keys still type-check. It reaches every print command (each iteration, `resume()` and `fork()`) as one `--settings '<json>'`, after Sandcastle's own flags and before `extraArgs`; Claude Code merges it over the user's and the project's settings. A `--settings` in `extraArgs` replaces it wholesale.
