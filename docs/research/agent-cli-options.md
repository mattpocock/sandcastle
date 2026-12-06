# Agent CLI options: what our providers expose, what the CLIs accept, and what we could generate

Research note for #1693 (a user wants `--max-budget-usd` on `claudeCode()`). The question behind it: Sandcastle builds a fixed command line for each agent CLI, so every flag we don't model is out of reach, and the CLIs add flags faster than we do. This note covers, for each of the six agent providers in `src/AgentProvider.ts`:

1. what the provider exposes and how it builds the print command;
2. what the real CLI accepts in non-interactive mode;
3. the gaps, ranked by how much users would want them;
4. whether a machine-readable source of truth exists that we could generate code from.

It ends with what the accompanying PR does and a codegen proposal.

## Method and versions

Every CLI was installed fresh into an empty npm prefix (or, for Cursor, from the tarball its install script points at) and its `--help` read verbatim. Where a claim depends on parse behaviour, the real CLI was run with no credentials so it parses argv and then fails on auth, which tells a parse error apart from a runtime one. Versions, all current on 2026-12-02:

| Agent       | Package / binary                                                    | Version               |
| ----------- | ------------------------------------------------------------------- | --------------------- |
| Claude Code | `@anthropic-ai/claude-code` (+ `@anthropic-ai/claude-agent-sdk`)    | 2.1.334 (SDK 0.3.334) |
| Codex       | `@openai/codex`                                                     | 0.173.0               |
| Cursor      | `agent` from `downloads.cursor.com/lab/2026.12.02-5c6ebdc`          | 2026.12.02-5c6ebdc    |
| OpenCode    | `opencode-ai` (+ `@opencode-ai/sdk`)                                | 1.19.6                |
| Copilot     | `@github/copilot`                                                   | 1.0.118               |
| pi          | `@earendil-works/pi-coding-agent` (`@mariozechner/…` is deprecated) | 1.7.0                 |

## Summary

| Agent       | Top gaps (non-interactive)                                                                                                      | Machine-readable source                                                                                                                                   | Codegen?                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Claude Code | `--max-budget-usd`, `--max-turns`, `--allowedTools`/`--disallowedTools`, `--mcp-config`, `--append-system-prompt`, `--settings` | No JSON help. The Agent SDK ships an auto-generated `Settings` type, versioned with the CLI. SDK `Options` do **not** map 1:1 to flags.                   | Flags: no. Settings (via `--settings <json>`): yes, from the SDK's `Settings` type. |
| Codex       | `-c` config overrides (developer instructions, MCP servers), `--output-schema`, `--add-dir`, `--ephemeral`                      | `config.schema.json`, generated from the Rust `ConfigToml` type, committed and attached to every release. Clap definitions in `codex-rs/exec/src/cli.rs`. | Config (via `-c key=value`): yes, the most realistic of the six. Flags: no.         |
| Cursor      | `--approve-mcps`, `--trust`, `--sandbox`, `--add-dir`, `--mode plan\|ask`                                                       | Nothing published. Its docs URLs now redirect to another product's docs.                                                                                  | No.                                                                                 |
| OpenCode    | per-run config (permissions, agent `steps`, MCP), `--file`, `--title`, `--pure`                                                 | `https://opencode.ai/config.json`, the server's OpenAPI and `@opencode-ai/sdk`'s generated `Config` type, versioned with the CLI.                         | Config (via `OPENCODE_CONFIG_CONTENT`): yes. Flags: no.                             |
| Copilot     | `--max-ai-credits`, `--allow-tool`/`--deny-tool`, `--additional-mcp-config`, `--no-custom-instructions`, `--reasoning-effort`   | Nothing published (help text only).                                                                                                                       | No.                                                                                 |
| pi          | `--append-system-prompt`, `--tools`/`--exclude-tools`, `--approve`, `-e` extensions, extension-registered flags                 | `settings.schema.json` in the npm package; `Args` interface in `dist/cli/args.d.ts`.                                                                      | Settings: possible but low value. Flags: no (extensions add flags at runtime).      |

The pattern holds across all six: **no CLI publishes a machine-readable description of its flags**, but three of them (Claude Code, Codex, OpenCode) publish a versioned schema of their **configuration**, and each has a way to pass configuration on the command line or in the environment. So the durable design is a hand-written mapping for the handful of flags Sandcastle must own, a typed escape hatch (`extraArgs`) for every other flag, and, later, a generated typed `config`/`settings` option where a schema exists.

## Bugs and drift found on the way

These are outside #1693 and not fixed in its PR; each deserves its own issue.

1. **Codex `approvalsReviewer: "auto_review"` is broken on Codex 0.173.** The provider emits `codex exec … -a on-request -s danger-full-access …`. `codex exec` no longer accepts `-a` (`error: unexpected argument '-a' found`; it is a top-level `codex` option only), and `codex exec resume`/`fork` reject `-s` as well. `-c approval_policy="on-request" -c sandbox_mode="danger-full-access"` works on all three verbs.
2. **Claude Code `permissionMode`**: the CLI's listed choices are now `acceptEdits, auto, bypassPermissions, manual, dontAsk, plan`. `default` still parses (hidden), `manual` is missing from our type.
3. **pi `thinking`**: pi 1.x adds `max`; our type stops at `xhigh`. The guide still cites pi 0.73.1.
4. **Copilot `effort`**: the flag is now `--reasoning-effort` with `none, minimal, low, medium, high, xhigh, max`. `--effort` still parses as a hidden alias; our type allows only `low | medium | high`.
5. **OpenCode**: `--dangerously-skip-permissions` is now a hidden alias of `--auto` (the binary reads `e.auto || e.yolo || e["dangerously-skip-permissions"]`). It works; a future removal would silently stop skipping permissions, because yargs ignores unknown flags.
6. **Cursor and OpenCode take the prompt as a positional argument**, so a prompt that starts with `-` (a Markdown list, say) is parsed as an option. The PR puts `--` before the prompt for both, which fixes this too.

## Claude Code

### What the provider exposes

`ClaudeCodeOptions`: `effort`, `permissionMode`, `env`, `captureSessions`, `sessionStorage`. Print command (`buildClaudePrintCommand`):

```
claude --print --verbose [--dangerously-skip-permissions | --permission-mode M] --output-format stream-json --model M [--effort E] [--resume ID [--fork-session]]
```

The prompt goes on stdin, so nothing positional follows the flags.

### What the CLI accepts

`claude --help` (2.1.334) lists about 70 options. The [CLI reference](https://code.claude.com/docs/en/cli-reference) documents more, including hidden ones: `--max-turns` (print only), `--system-prompt-file`, `--append-system-prompt-file`, `--init`, `--maintenance`. Print-only flags: `--max-budget-usd`, `--max-turns`, `--json-schema`, `--no-session-persistence`, `--input-format`, `--include-partial-messages`. Several options are variadic (`--allowedTools <tools...>`, `--mcp-config <configs...>`, `--add-dir <directories...>`), which is safe at the end of our command only because the prompt is on stdin. Commander rejects unknown options (`error: unknown option '--bogus-flag'`).

`--max-budget-usd` counts only the spend of the current invocation: "totals restored from earlier runs don't count toward it" on `--resume` (CLI reference). So in Sandcastle it caps each iteration, not a run.

### Gaps, ranked

1. **Budget and turn caps**: `--max-budget-usd`, `--max-turns`. The direct ask of #1693; AFK loops are exactly where runaway spend happens. Stable, documented, and the SDK uses the same names (`maxBudgetUsd`, `maxTurns`).
2. **Tool permissions**: `--allowedTools`, `--disallowedTools`, `--tools`. Wanted by anyone running with `permissionMode` instead of the bypass.
3. **MCP**: `--mcp-config`, `--strict-mcp-config`.
4. **System prompt**: `--append-system-prompt(-file)`, `--system-prompt(-file)`.
5. **Settings**: `--settings <file-or-json>`, `--setting-sources`. A catch-all for hooks, permissions, env and model config.
6. **Structured output**: `--json-schema`. Overlaps with Sandcastle's own `Output.object`.
7. Others: `--add-dir`, `--fallback-model`, `--agents`, `--plugin-dir`, `--bare`, `--no-session-persistence` (would break session capture), `--exclude-dynamic-system-prompt-sections`.

### Machine-readable sources

- **JSON help**: none. The CLI is commander-based and prints text help only.
- **Settings schema**: two. [SchemaStore's `claude-code-settings.json`](https://json.schemastore.org/claude-code-settings.json) is community-maintained (recent commits are by outside contributors), unversioned and tracks latest. Better: `@anthropic-ai/claude-agent-sdk`'s `sdk.d.ts` exports `interface Settings` (185 top-level keys), headed "AUTO-GENERATED … from the settings JSON schema … `bun scripts/generate-sdk-types.ts`". The SDK's `package.json` pins `claudeCodeVersion: "2.1.334"`, so it is first-party and versioned in lockstep with the CLI.
- **SDK `Options` → CLI flags**: not one-to-one. The SDK's transport turns a subset of `Options` into flags (`--max-turns`, `--max-budget-usd`, `--model`, `--effort`, `--permission-mode`, `--mcp-config`, `--resume`, `--fork-session`, `--add-dir`, `--setting-sources`, `--json-schema`, …), but sends others (`allowedTools`, `systemPrompt`, `agents`, `hooks`, `canUseTool`) over the stream-json `initialize` control message, which Sandcastle's `--print` with a stdin prompt doesn't speak. It also uses private flags (`--sdk-url`, `--await-initialize`, `--initialize-fields`). The SDK has its own escape hatch, `extraArgs?: Record<string, string | null>` ("Additional CLI arguments to pass to Claude Code").

**Verdict**: generating flag options is not realistic. Generating a typed `settings` option from the SDK's `Settings` interface is (see the proposal below); it would cover permissions, hooks, env and more through one stable flag, `--settings '<json>'`.

## Codex

### What the provider exposes

`CodexOptions`: `effort`, `approvalsReviewer`, `env`, `captureSessions`, `sessionStorage`. Print command (`buildCodexPrintCommand`):

```
codex exec [resume ID | fork ID] --json (--dangerously-bypass-approvals-and-sandbox | -a on-request -s danger-full-access -c approvals_reviewer="auto_review") -m M [-c model_reasoning_effort="E"] [-]
```

The prompt goes on stdin; on resume and fork a trailing `-` positional says so.

### What the CLI accepts

`codex exec --help` (0.173.0): `-c key=value`, `--enable/--disable FEATURE`, `-i`, `-m`, `--oss`, `--local-provider`, `-p/--profile`, `-s/--sandbox`, `--approve-for-me`, `--dangerously-bypass-approvals-and-sandbox`, `--dangerously-bypass-hook-trust`, `-C`, `--worktree`, `--add-dir`, `--skip-git-repo-check`, `--trust`, `--ephemeral`, `--ignore-user-config`, `--ignore-rules`, `--output-schema FILE`, `--color`, `--json`, `-o FILE`, `--strict-config`, `--remote`. `codex exec resume` and `codex exec fork` accept a **subset**: no `-s`, `-p`, `-C`, `--add-dir`, `--oss`, `--approve-for-me`, `--color`. Clap rejects unknown or misplaced flags (`error: unexpected argument '-s' found`). There is no turn cap and no budget flag, in the CLI or in the config schema.

### Gaps, ranked

1. **Config overrides via `-c`**: `developer_instructions`, `mcp_servers.*`, `model_verbosity`, `shell_environment_policy.*`, `tools.*`, `features.*`. `-c` is the one flag every exec verb takes, and it reaches all 106 top-level config keys.
2. **`--output-schema`**: structured final output.
3. **`--add-dir`, `--ephemeral`, `--ignore-user-config`, `--ignore-rules`**: environment control (fresh runs only, for `--add-dir`).
4. **`--profile`**: fresh runs only.

### Machine-readable sources

- **Config schema**: `codex-rs/core/config.schema.json`, generated from the `ConfigToml` Rust type with `just write-config-schema` (`codex-rs/core/src/config/schema.md`), checked by `schema_tests.rs`, attached to every GitHub release as `config-schema.json` by `.github/workflows/rust-release.yml`, and deployed to [developers.openai.com/codex/config-schema.json](https://developers.openai.com/codex/config-schema.json). Draft-07, `additionalProperties: false`. It changes several times a day on `main`, so pin a release tag.
- **Flags**: clap derive structs in [`codex-rs/exec/src/cli.rs`](https://github.com/openai/codex/blob/main/codex-rs/exec/src/cli.rs). No JSON export. (`codex app-server generate-json-schema` and `generate-ts` describe the app-server protocol, not the CLI.)

**Verdict**: codegen of a typed `config` option rendered as `-c` flags is the most realistic codegen of the six: first-party schema, release-versioned asset, and a single transport (`-c dotted.key=<TOML>`) that works on fresh, resume and fork.

## Cursor

### What the provider exposes

`CursorOptions`: `env`, `captureSessions`, `sessionStorage`. Print command:

```
agent --print --output-format stream-json --model M [--force] [--resume=ID]
```

The prompt goes on stdin (#968, #1291); with no positional prompt, print mode reads it from there.

### What the CLI accepts

`agent --help` (2026.12.02): `--api-key`, `-H/--header`, `-e/--endpoint`, `-p/--print`, `--output-format`, `--stream-partial-output`, `--mode plan|ask`, `--plan`, `--resume [chatId]`, `--continue`, `--model` (with bracket overrides such as `[context=1m,effort=high]`), `-f/--force`, `--yolo`, `--auto-review`, `--sandbox enabled|disabled`, `--approve-mcps`, `--trust`, `--workspace`, `--add-dir`, `--plugin-dir`, `-w/--worktree [name]`, `--worktree-base`, `--skip-worktree-setup`. The prompt is variadic (`[prompt...]`), and `--resume` and `--worktree` take optional values, so a flag placed just before the prompt can swallow it; `--` ends option parsing (checked: the CLI reaches its auth check with `-- "hello"`). No turn cap, no budget, no system-prompt flag, no MCP-config flag.

### Gaps, ranked

1. **`--approve-mcps`**: headless runs can't approve MCP servers interactively.
2. **`--trust`**: skip the workspace trust prompt.
3. **`--sandbox enabled|disabled`**: Cursor's own sandbox, redundant inside Sandcastle's but users ask to turn it off.
4. **`--add-dir`, `--mode plan|ask`, `--auto-review`, `-H`.**

### Machine-readable sources

None. Cursor's CLI docs URLs (`cursor.com/docs/cli/...`) now return `308` redirects to another vendor's documentation (`docs.grok.com/build/...`) that describes a different CLI, so `agent --help` is the only reliable reference. Config lives in `~/.cursor/cli-config.json` and `.cursor/cli.json` with no published schema. **Verdict**: hand-written mapping plus `extraArgs`.

## OpenCode

### What the provider exposes

`OpenCodeOptions`: `variant`, `agent`, `env`, `captureSessions`, `sessionStorage`. Print command:

```
opencode run --format json --model M [--variant V] [--agent A] [--dangerously-skip-permissions] [--session ID [--fork]]
```

The prompt goes on stdin (#968, #1291): `opencode run` appends a piped stdin to its message, so with no message it is the whole prompt.

### What the CLI accepts

`opencode run --help` (1.19.6, yargs): `--print-logs`, `--log-level`, `--pure`, `--command`, `-c`, `-s/--session`, `--fork`, `-m`, `--agent`, `--format`, `-f/--file` (array), `--title`, `--attach`, `-p/-u` (server auth), `--dir`, `--port`, `--variant`, `--thinking`, `-i`, `--auto` (plus hidden `--yolo`, `--dangerously-skip-permissions`). The positional `message..` is an array, and so is `--file`, which would swallow a following prompt; the binary joins `[...message, ...argv["--"]]`, so `--` before the prompt is honoured. Yargs is not strict here: unknown flags are ignored silently. No turn cap or budget flag; the config has per-agent `steps`.

### Gaps, ranked

1. **Per-run configuration**: `permission` rules, per-agent `steps` (a turn cap), `mcp`, `instructions`, `provider` options. Not flags: they reach a run through `OPENCODE_CONFIG_CONTENT` (inline JSON config) or `OPENCODE_CONFIG` (a path), both read by the binary, and `OPENCODE_PERMISSION`.
2. **`--file`**: attach files to the prompt.
3. **`--title`, `--pure`, `--log-level`.**

### Machine-readable sources

- [`https://opencode.ai/config.json`](https://opencode.ai/config.json): JSON Schema (draft 2020-12) for the config file, generated from the source. Tracks latest; not versioned at that URL.
- The server's OpenAPI (`opencode serve` serves it), from which `@opencode-ai/sdk` is generated (`dist/gen/types.gen.d.ts` has a `Config` type). The SDK is published at the same version as the CLI (1.19.6), so it is versioned.
- Flags: yargs builders in the source, no JSON export.

**Verdict**: a typed `config` option, generated from the SDK's `Config` type and passed as `OPENCODE_CONFIG_CONTENT`, is realistic. Note that the provider's `env` already lets users set `OPENCODE_CONFIG_CONTENT` by hand today.

## Copilot

### What the provider exposes

`CopilotOptions`: `effort`, `env`, `captureSessions`, `sessionStorage`. Print command:

```
copilot --output-format json --model M [--allow-all-tools] [--effort E] [--resume=ID]
```

The prompt goes on stdin (#968, #1291). Copilot's docs call a piped prompt a non-interactive session, like `-p`, and ignore stdin when `-p` is given, so the command has no `-p`.

### What the CLI accepts

`copilot --help` (1.0.118, clap-style, rejects unknown flags) lists about 90 options. The ones that matter in `-p` mode: `--max-ai-credits` (session cap, minimum 30, a soft cap, per `copilot help limits`), `--allow-tool`/`--deny-tool`/`--available-tools`/`--excluded-tools`, `--allow-all-paths`, `--allow-url`/`--deny-url`, `--allow-all`/`--yolo`, `--additional-mcp-config`, `--disable-mcp-server`, `--disable-builtin-mcps`, `--add-dir`, `--agent`, `--no-custom-instructions`, `--reasoning-effort` (hidden alias `--effort`), `--secret-env-vars`, `--usage-output-file`, `--no-auto-update`, `--context`, `--mode`, `--autopilot`, `--max-autopilot-continues`.

### Gaps, ranked

1. **`--max-ai-credits`**: the Copilot equivalent of Claude's budget cap.
2. **Tool and path permissions**: `--allow-tool`, `--deny-tool`, `--allow-all-paths`. `--allow-all-tools` alone denies paths outside the cwd.
3. **MCP**: `--additional-mcp-config`, `--disable-builtin-mcps`.
4. **`--no-auto-update`**: stop a background download inside a sandbox.
5. **`--reasoning-effort`** levels beyond `low|medium|high`; `--usage-output-file` (usage that Sandcastle could read).

### Machine-readable sources

None published. `copilot help config` documents settings in prose; the binary embeds no settings schema URL. **Verdict**: hand-written mapping plus `extraArgs`.

## pi

### What the provider exposes

`PiOptions`: `thinking`, `env`, `captureSessions`, `sessionStorage`. Print command:

```
pi -p --mode json --model M [--thinking T] [--session ID | --fork ID]
```

The prompt goes on stdin.

### What the CLI accepts

`pi --help` (1.7.0): `--provider`, `--model`, `--api-key`, `--system-prompt`, `--append-system-prompt` (repeatable), `--mode`, `--session`, `--session-id`, `--fork`, `--session-dir`, `--agent-dir`, `--no-session`, `--name`, `--models`, `--no-tools`, `--no-builtin-tools`, `--tools`, `--exclude-tools`, `--thinking` (now with `max`), `-e/--extension`, `--no-extensions`, `--no-mcp`, `--skill`, `--no-skills`, `--prompt-template`, `--no-context-files`, `--approve`/`--no-approve`, `--offline`, `--`. pi's parser keeps unknown flags for extensions ("Extensions can register additional flags"), so it is the CLI that most needs a pass-through.

### Gaps, ranked

1. **`--approve`**: in print mode pi can't ask for project trust, so it skips trust-gated project files (`.pi/` settings, extensions, MCP) unless `defaultProjectTrust: "always"` or `--approve` (pi `docs/security.md`, "Project trust without an interactive prompt"). Likely the cause of "my project's pi config is ignored under Sandcastle".
2. **`--append-system-prompt`, `--system-prompt`.**
3. **`--tools`, `--exclude-tools`, `--no-tools`.**
4. **Extension flags** and `-e`, which only a pass-through can reach.

### Machine-readable sources

The npm package ships `schemas/settings.schema.json` ("generated from TypeScript source … `npm run generate:schemas`") and `dist/cli/args.d.ts`, whose `Args` interface lists every parsed flag in camelCase. Both are versioned with the package. But `Args` doesn't carry the flag spellings or arities, extensions add flags at runtime, and pi has no "settings on the command line" flag. **Verdict**: hand-written mapping plus `extraArgs`.

## What the PR does

The smallest change that solves #1693 for every provider without committing to a bigger design:

- **`extraArgs` on all six providers**: `readonly string[] | (() => readonly string[])`. Each argument is shell-quoted (the same `shellEscape` the providers already use) and appended after Sandcastle's own flags. Where the prompt is positional (`cursor`, `opencode`), the args go before a new `--` that precedes the prompt; for `codex` resume and fork, before the `-` stdin marker. A function is called every time a print command is built: every iteration, `resume()` and `fork()`. It takes no arguments today, so a context argument can be added later without breaking callers.
- **Print mode only.** `interactive()` is untouched: many of these flags are print-only (`--max-budget-usd`, `--max-turns`, `--json-schema`), and Codex's interactive CLI is a different command from `codex exec`. An interactive equivalent can be a separate, additive option.
- **No validation against Sandcastle's own flags.** Arguments are tokens with unknown arity (`["--append-system-prompt", "--model is fine"]` is legitimate), so a token check would give false positives. The docs say not to repeat a flag Sandcastle passes; the CLIs differ on duplicates (commander and pi keep the last, yargs makes an array, clap errors).
- **Two typed options on `claudeCode()`**: `maxBudgetUsd` and `maxTurns`, mapping to `--max-budget-usd` and `--max-turns`. They are the top-ranked gap, stable and documented, print-only like the rest of the print command, and named as the Claude Agent SDK names them. Validated at construction (positive finite number; positive integer).

Left out deliberately: the bugs listed above, typed options for any other agent, a cross-agent "limits" abstraction (Copilot's credit cap and Claude's dollar cap measure different things), and codegen.

## Codegen proposal (not built)

Generate typed **configuration** options, not flag options, for the three agents with first-party versioned schemas. Flags stay hand-written: they are few, they carry Sandcastle-owned semantics (permissions, sessions, output format), and no agent publishes them in a machine-readable form.

| Agent       | Generated type                    | Source (pinned)                                                                                           | Transport at run time                                     |
| ----------- | --------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Codex       | `CodexConfig` (from `ConfigToml`) | `config-schema.json` asset of a `rust-vX.Y.Z` release of `openai/codex`                                   | `codex({ config })` → one `-c dotted.key=<TOML>` per leaf |
| Claude Code | `ClaudeCodeSettings`              | `interface Settings` in `@anthropic-ai/claude-agent-sdk/sdk.d.ts` at a pinned version                     | `claudeCode({ settings })` → `--settings '<json>'`        |
| OpenCode    | `OpenCodeConfig`                  | `Config` in `@opencode-ai/sdk/dist/gen/types.gen.d.ts` at a pinned version (or `opencode.ai/config.json`) | `opencode({ config })` → `OPENCODE_CONFIG_CONTENT` env    |

How it would work:

- A script under `scripts/` (say `scripts/generate-agent-config-types.ts`) fetches each pinned source and writes `src/generated/<agent>-config.ts`: JSON Schema → TS with `json-schema-to-typescript` for Codex, and a copy of the `.d.ts` declaration (with its dependencies inlined) for Claude Code and OpenCode. Generated files are committed, with a header naming the source and version, so the published types never depend on those packages (keeping `tests/publicTypeDependencies.test.ts` green).
- The pinned versions live in one file next to the script, beside the agent install lines in `src/InitService.ts`, so bumping the agent a template installs and bumping its types happen together.
- Staying in sync: a scheduled CI job runs the script against the latest release of each agent and opens a PR when the output changes, the same way the lint-shrink workflow opens its PR. A test round-trips a sample `config` through the renderer (for Codex, that each `-c` value parses as TOML).
- Generated types should be permissive at the edges (`additionalProperties` allowed, or an index signature) so a user on a newer CLI than our pin isn't blocked, and `extraArgs` stays as the escape hatch for flags.

Not proposed: generating flag options from help text or clap/commander/yargs source. None of those is a stable, versioned contract, the arities and the print-only rules aren't machine-readable, and the flags Sandcastle owns would still have to be excluded by hand.
