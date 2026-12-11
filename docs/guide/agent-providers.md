# Agent providers

This page lists every agent provider Sandcastle ships. Each one's Guide sets it up, and its Reference entry lists its options. [Agent provider](./pieces-of-a-run.md#agent-provider) teaches what an agent provider is.

| Agent                                    | [`--agent`](./cli.md#agent) | Login                                                                                                                                                  | Reference                                            |
| ---------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| [Claude Code](./guide-claude-code.md)    | `--agent claude-code`       | [`CLAUDE_CODE_OAUTH_TOKEN`](./environment-variables.md#claude-code-oauth-token) or [`ANTHROPIC_API_KEY`](./environment-variables.md#anthropic-api-key) | [`claudeCode()`](./agent-provider-api.md#claudecode) |
| [Codex](./guide-codex.md)                | `--agent codex`             | [`CODEX_API_KEY`](./environment-variables.md#codex-api-key)                                                                                            | [`codex()`](./agent-provider-api.md#codex)           |
| [GitHub Copilot CLI](./guide-copilot.md) | `--agent copilot`           | [`COPILOT_GITHUB_TOKEN`](./environment-variables.md#copilot-github-token)                                                                              | [`copilot()`](./agent-provider-api.md#copilot)       |
| [Cursor](./guide-cursor.md)              | `--agent cursor`            | [`CURSOR_API_KEY`](./environment-variables.md#cursor-api-key)                                                                                          | [`cursor()`](./agent-provider-api.md#cursor)         |
| [OpenCode](./guide-opencode.md)          | `--agent opencode`          | [`OPENCODE_API_KEY`](./environment-variables.md#opencode-api-key)                                                                                      | [`opencode()`](./agent-provider-api.md#opencode)     |
| [Pi](./guide-pi.md)                      | `--agent pi`                | [`ANTHROPIC_API_KEY`](./environment-variables.md#anthropic-api-key)                                                                                    | [`pi()`](./agent-provider-api.md#pi)                 |
| [Mistral Vibe](./guide-vibe.md)          | `--agent vibe`              | [`MISTRAL_API_KEY`](./environment-variables.md#mistral-api-key)                                                                                        | [`vibe()`](./agent-provider-api.md#vibe)             |

Others publish agent providers as their own packages. [Community providers](./community-providers.md) lists them.
