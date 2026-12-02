---
"@ai-hero/sandcastle": minor
---

`codex()` takes `config`: any key of Codex's `config.toml` as a typed, nested object, such as `developer_instructions` or `mcp_servers`. Its type, `CodexConfig` (exported), is generated from the `config-schema.json` of Codex 0.173.0, so your editor completes and checks every key; it leaves out the keys Sandcastle sets itself (`model`, `model_reasoning_effort`, `approval_policy`, `sandbox_mode`, `approvals_reviewer`), and throws if one is set anyway. Each value reaches `codex exec`, `codex exec resume` and `codex exec fork` as a `-c key=<TOML>` override, after Sandcastle's own flags and before `extraArgs`.
