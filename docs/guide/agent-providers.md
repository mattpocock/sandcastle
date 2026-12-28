# Agent providers

Sandcastle ships [agent providers](./glossary.md#agent-provider) for Claude Code, Codex, Pi, Copilot, Cursor and OpenCode: `claudeCode()`, `codex()`, `pi()`, `copilot()`, `cursor()` and `opencode()`, all exported from `@ai-hero/sandcastle`. Each takes a model string and, optionally, provider-specific options:

```typescript
import { run, codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

await run({
  agent: codex("gpt-5.4", { effort: "high" }),
  sandbox: docker(),
  prompt: "Fix issue #42 in this repo.",
});
```

## `ClaudeCodeOptions`

The `claudeCode()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: claudeCode("opus", { effort: "high" });
```

| Option            | Type                                                                                                         | Default | Description                                                                                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`          | `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"`                                                    | —       | Claude Code reasoning effort level (`max` is Opus only)                                                                                                                                                                                                         |
| `env`             | `Record<string, string>`                                                                                     | `{}`    | Environment variables injected by this agent provider                                                                                                                                                                                                           |
| `captureSessions` | `boolean`                                                                                                    | `true`  | Capture the [agent](./glossary.md#agent)'s session JSONL to [host](./glossary.md#host) for `claude --resume`                                                                                                                                                    |
| `permissionMode`  | `"default"` \| `"acceptEdits"` \| `"plan"` \| `"auto"` \| `"dontAsk"` \| `"bypassPermissions"` \| `"manual"` | —       | Maps to Claude's `--permission-mode` flag. When set, replaces Sandcastle's default `--dangerously-skip-permissions` on AFK runs. Use `"auto"` for AI-mediated per-tool approve/deny without bypass. `"manual"` needs a recent Claude Code (2.1.100 rejects it). |
| `maxBudgetUsd`    | `number`                                                                                                     | —       | Maps to Claude's `--max-budget-usd`: stops each `claude --print` invocation once its estimated spend reaches this many US dollars. Per invocation, not per run.                                                                                                 |
| `maxTurns`        | `number`                                                                                                     | —       | Maps to Claude's `--max-turns`: stops each `claude --print` invocation after this many agentic turns. Per invocation, not per run.                                                                                                                              |
| `config`          | `ClaudeCodeConfig`                                                                                           | —       | Claude Code configuration, as one `--settings` flag. See [Claude Code `config`](#claude-code-config).                                                                                                                                                           |
| `extraArgs`       | `string[]` \| `() => string[]`                                                                               | —       | More arguments for the print command. See [Extra CLI arguments](#extra-cli-arguments).                                                                                                                                                                          |

`maxBudgetUsd` and `maxTurns` apply to each invocation of Claude Code: every [iteration](./glossary.md#iteration), `resume()` and `fork()` starts a fresh count. When Claude Code stops at either limit, it exits with code 1, but the run doesn't fail. The iteration ends, keeps its commits, and the next iteration starts in a fresh context, up to `maxIterations`; see [Iterations stopped at a limit](./iterations.md#iterations-stopped-at-a-limit). Claude Code checks the budget against its own cost estimate, and one call can pass it, so leave headroom. To change the cap from one invocation to the next, use the function form of `extraArgs` below.

## `CodexOptions`

The `codex()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: codex("gpt-5.4", { effort: "high" });
```

| Option              | Type                                                      | Default | Description                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | --------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`            | `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"` | —       | Codex reasoning effort level via `model_reasoning_effort`                                                                                                                                                                                                                                                                                                 |
| `env`               | `Record<string, string>`                                  | `{}`    | Environment variables injected by this agent provider                                                                                                                                                                                                                                                                                                     |
| `captureSessions`   | `boolean`                                                 | `true`  | Capture Codex rollout JSONL to host for resume                                                                                                                                                                                                                                                                                                            |
| `approvalsReviewer` | `"user"` \| `"auto_review"`                               | —       | Maps to Codex's `approvals_reviewer` config. When `"auto_review"`, swaps `--dangerously-bypass-approvals-and-sandbox` for `-c approval_policy="on-request" -c sandbox_mode="danger-full-access"` so the reviewer agent evaluates each approval request. Set with `-c` because `codex exec` rejects `-a`, and `codex exec resume`/`fork` also reject `-s`. |
| `config`            | `CodexConfig`                                             | —       | Codex configuration, as `-c` overrides. See [Codex `config`](#codex-config).                                                                                                                                                                                                                                                                              |
| `extraArgs`         | `string[]` \| `() => string[]`                            | —       | More arguments for `codex exec`. See [Extra CLI arguments](#extra-cli-arguments).                                                                                                                                                                                                                                                                         |

## `PiOptions`

The `pi()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: pi("anthropic/sonnet", { thinking: "high" });
```

| Option            | Type                                                                                | Default | Description                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `thinking`        | `"off"` \| `"minimal"` \| `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"` | —       | Pi reasoning effort level via the `--thinking` flag. `"max"` needs pi 1.x; pi 0.73.1 ignores it with a warning. |
| `env`             | `Record<string, string>`                                                            | `{}`    | Environment variables injected by this agent provider                                                           |
| `captureSessions` | `boolean`                                                                           | `true`  | Capture pi session JSONL to host for `pi --session <id>`                                                        |
| `extraArgs`       | `string[]` \| `() => string[]`                                                      | —       | More arguments for `pi -p`. See [Extra CLI arguments](#extra-cli-arguments).                                    |

Without `thinking`, Sandcastle passes no `--thinking` flag, and pi uses its own default (`medium`). Some models reject that default. With pi 0.73.1, `anthropic/claude-haiku-5-5` fails with a 400 (`"thinking.type.enabled" is not supported for this model`). For a model like that, pass `{ thinking: "off" }`.

## `CopilotOptions`

The `copilot()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: copilot("claude-sonnet-5.5", { effort: "high" });
```

| Option            | Type                                                                                 | Default | Description                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`          | `"none"` \| `"minimal"` \| `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"` | —       | Copilot reasoning effort level via the `--reasoning-effort` flag. Which levels work depends on the model. Copilot 1.0.10 to 1.0.40 accept `"low"` to `"xhigh"`; `"none"` and `"max"` need 1.0.60, `"minimal"` 1.0.80. |
| `env`             | `Record<string, string>`                                                             | `{}`    | Environment variables injected by this agent provider                                                                                                                                                                 |
| `captureSessions` | `boolean`                                                                            | `true`  | Capture Copilot's session events to host for `copilot --resume`                                                                                                                                                       |
| `extraArgs`       | `string[]` \| `() => string[]`                                                       | —       | More arguments for `copilot`.    See [Extra CLI arguments](#extra-cli-arguments).                                                                                                                                     |

## Extra CLI arguments

Every agent provider accepts `extraArgs`: arguments for a flag of the agent's CLI that Sandcastle has no option for. Each one is shell-quoted and added to the command Sandcastle runs for `run()`, after Sandcastle's own flags:

```typescript
agent: claudeCode("opus", {
  extraArgs: ["--mcp-config", ".sandcastle/mcp.json"],
});
```

| Provider       | Command         | Where the arguments go                                     |
| -------------- | --------------- | ---------------------------------------------------------- |
| `claudeCode()` | `claude -p`     | Last (the [prompt](./glossary.md#prompt) arrives on stdin) |
| `codex()`      | `codex exec`    | Last, before the `-` that reads the prompt from stdin      |
| `pi()`         | `pi -p`         | Last (the prompt arrives on stdin)                         |
| `copilot()`    | `copilot`       | Last (the prompt arrives on stdin)                         |
| `cursor()`     | `agent --print` | Last (the prompt arrives on stdin)                         |
| `opencode()`   | `opencode run`  | Last (the prompt arrives on stdin)                         |

Pass a function instead of an array to work the arguments out each time. Sandcastle calls it every time it starts the agent: once per iteration, and again for `resume()` and `fork()`. For example, a budget your own code keeps up to date between iterations:

```typescript
import { readFileSync } from "node:fs";

const agent = claudeCode("opus", {
  extraArgs: () => [
    "--max-budget-usd",
    readFileSync("budget-left.txt", "utf8").trim(),
  ],
});
```

Some rules:

- `extraArgs` applies to `run()` and the [sandbox](./glossary.md#sandbox) and [worktree](./glossary.md#worktree) `run()` methods.
- Don't repeat a flag Sandcastle already passes, such as `--model` or the output format. Agent CLIs handle a repeated flag differently: some keep the last value, some fail.
- Codex's `codex exec resume` and `codex exec fork` reject some flags `codex exec` takes, such as `-s` and `--add-dir`. Its `-c key=value` config overrides work on all three.

## Typed configuration

Much of what you'd change about an agent isn't a flag: it's the agent's own configuration, such as Codex's developer instructions and MCP servers. Some agent providers take that configuration as a typed option, named the way the agent names it. Its type is generated from the agent's own published schema, so your editor completes every key, shows upstream's description of it, and rejects a misspelled one:

```typescript
agent: codex("gpt-5.4", {
  config: {
    developer_instructions: "Run `npm test` before you finish.",
    mcp_servers: { docs: { command: "npx", args: ["-y", "docs-mcp"] } },
  },
});
```

Each type was generated from one pinned version of the agent, shown below. Sandcastle doesn't check which version you have installed: it passes your configuration through, and the agent decides what to do with a key it doesn't know. `sandcastle init` installs the latest agent, which may know keys newer than these types. Reach those through `extraArgs` (Codex: `["-c", "key=value"]`; Claude Code: see [Claude Code `config`](#claude-code-config)). OpenCode has no flag for its configuration, so reach those through `env.OPENCODE_CONFIG_CONTENT` or the repo's `opencode.json` instead (see [OpenCode `config`](#opencode-config)). New keys reach the types when a Sandcastle release moves these pins.

<!-- agent-config:start -->
<!-- Generated by `npm run agent-config` from scripts/agent-config-manifest.json. Do not edit. -->

| Agent       | Option                   | Type               | Generated from                                                                                                      | CLI version |
| ----------- | ------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------- | ----------- |
| Codex       | `codex({ config })`      | `CodexConfig`      | [`config-schema.json`, rust-v0.173.0](https://github.com/openai/codex/releases/tag/rust-v0.173.0)                   | 0.173.0     |
| Claude Code | `claudeCode({ config })` | `ClaudeCodeConfig` | [`@anthropic-ai/claude-agent-sdk`, 0.3.334](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk/v/0.3.334) | 2.1.334     |
| OpenCode    | `opencode({ config })`   | `OpenCodeConfig`   | [`@opencode-ai/sdk`, 1.19.6](https://www.npmjs.com/package/@opencode-ai/sdk/v/1.19.6)                               | 1.19.6      |

<!-- agent-config:end -->

Every setting has one home. A key that duplicates one of the provider's own options, such as the model, is left out of the type, and setting it anyway (from untyped code, say) throws when the provider is created, naming the option to use instead. Each section below lists those keys.

Configuration reaches the agent's command in every iteration of `run()`, `resume()` and `fork()`. Codex gets it as `-c` flags and Claude Code as one `--settings` flag, both after Sandcastle's own flags and before `extraArgs`. OpenCode has no flag for it, so it gets an `OPENCODE_CONFIG_CONTENT` environment variable, set on that command alone. The types are exported by name (`CodexConfig`, `ClaudeCodeConfig`, `OpenCodeConfig`), so you can build configuration in a module of its own.

### Codex `config`

`codex()`'s `config` is a `CodexConfig`: any key of Codex's `config.toml`, written as a nested object. It omits the keys Sandcastle sets itself: `model` (the model argument), `model_reasoning_effort` (`effort`), `approval_policy`, `sandbox_mode` and `approvals_reviewer` (`approvalsReviewer`).

Sandcastle turns each value into one `-c key=value` override, its key dotted and its value TOML. Codex applies overrides in order and the last one for a key wins, so a `-c` in `extraArgs` overrides the same key in `config`. Codex splits a key on `.` and doesn't read quotes in it, so a key that isn't a bare TOML key (`"my.server"`) can't be written dotted. Sandcastle puts those keys, and only those, in one inline table at their parent's path (`-c 'mcp_servers={ "my.server" = { ... } }'`), ahead of their siblings' overrides. Checked on Codex 0.173.0, nothing is lost by this: an inline table is merged into the same table in your `config.toml`, not swapped in for it, so your other MCP servers, and the keys of the same server that `config` doesn't set, are kept. The one thing an inline table replaces is an earlier `-c` for the same table, so put a `-c` for it in `extraArgs` (which come after) rather than relying on order the other way round.

### Claude Code `config`

`claudeCode()`'s `config` is a `ClaudeCodeConfig`: any key of Claude Code's `settings.json`, such as `permissions` or `hooks`. Its type is `interface Settings` from the Agent SDK, which upstream generates from Claude Code's settings JSON schema. It keeps upstream's `[k: string]: unknown` index signature, so a key newer than the type still type-checks, though nothing checks its value.

It rejects the keys Sandcastle sets itself: `model` (the model argument), `effortLevel` (`effort`), `env` (`env`) and `permissions.defaultMode` (`permissionMode`). They're typed `never` rather than left out, so the index signature can't let them back in.

```typescript
agent: claudeCode("opus", {
  config: {
    permissions: { deny: ["WebFetch", "Bash(curl:*)"] },
    includeCoAuthoredBy: false,
  },
});
```

Sandcastle passes the whole object as Claude Code's `--settings '<json>'`. Claude Code loads it into its "flag settings" layer, which is merged over the user's and the project's settings (`.claude/settings.json`), not swapped in for them: a `permissions.deny` here adds to the project's. A `deny` applies even with Sandcastle's default `--dangerously-skip-permissions`. An empty object passes nothing.

Claude Code keeps only the last `--settings` it's given. A `--settings` in `extraArgs` doesn't merge with `config`: it replaces it wholesale, even when the two set different keys. To reach a key newer than the type, put it in `config` (the index signature allows it) rather than in a second `--settings`.

`permissions.allow` rules here apply in the sandbox. The ones your repo commits in `.claude/settings.json` or `.claude/settings.local.json` don't: Claude Code ignores them in a workspace nobody has trusted, and warns on stderr (`this workspace has not been trusted`). The warning is harmless, and doesn't fail the run. The rules matter only with a `permissionMode` that checks them: Sandcastle's default `--dangerously-skip-permissions` allows those tool calls anyway. Checked on Claude Code 2.1.353.

Claude Code is unforgiving about a wrong value type. Checked on Claude Code 2.1.334: a single malformed value, such as `permissions.deny` given a string rather than an array, makes it drop the whole flag settings layer without a warning, so none of your settings apply.

### OpenCode `config`

`opencode()`'s `config` is an `OpenCodeConfig`: any key of OpenCode's `opencode.json`, such as `permission`, `agent` (with each agent's `steps` cap) and `mcp`. It's strict at the top level, so a misspelled top-level key is a type error. It omits the keys Sandcastle sets itself: `model` (the model argument) and `default_agent` (`agent`).

```typescript
agent: opencode("opencode/big-pickle", {
  config: {
    agent: { build: { steps: 40 } },
    permission: { bash: { "*": "allow", "git push *": "deny" } },
  },
});
```

Sandcastle sends it as JSON in the `OPENCODE_CONFIG_CONTENT` environment variable of the print command, the way OpenCode's own SDK passes configuration to its server. OpenCode 1.19.6 deep-merges it over the repo's own `opencode.json`:

- A key set in `config` wins over the same key in `opencode.json`, at any depth.
- Keys `config` doesn't set are kept, including siblings in the same object (`agent.build.temperature` survives a `config` that only sets `agent.build.steps`).
- Arrays such as `instructions` and `plugin` are appended to the file's, not replaced.
- OpenCode drops a top-level key it doesn't know, and fails the run on a value of the wrong type.

Permission rules in `config` still apply under `--dangerously-skip-permissions`, which Sandcastle passes in a sandbox: a `deny` pattern blocks the matching tool call.

Setting both `config` and `env.OPENCODE_CONFIG_CONTENT` throws, since one would overwrite the other. For a key newer than the generated type, set `OPENCODE_CONFIG_CONTENT` in `env` yourself (without `config`), or put it in the repo's `opencode.json`.

## Provider `env`

Both **agent providers** and **[sandbox providers](./glossary.md#sandbox-provider)** accept an optional `env: Record<string, string>` in their options. These environment variables are merged with the `.sandcastle/.env` resolver output at launch time:

```typescript
await run({
  agent: claudeCode("opus", {
    env: { ANTHROPIC_API_KEY: "sk-ant-..." },
  }),
  sandbox: docker({
    env: { DOCKER_SPECIFIC_VAR: "value" },
  }),
  prompt: "Fix issue #42",
});
```

**Merge rules:**

- Provider env (agent + [sandbox](./glossary.md#sandbox)) overrides `.sandcastle/.env` resolver output for shared keys
- Agent provider env and sandbox provider env **must not overlap** — if they share any key, `run()` throws an error
- When `env` is not provided, it defaults to `{}`
- Under `createSandbox()` and `worktree.createSandbox()`, the container starts before any agent is chosen, so each `sandbox.run()` applies its agent's `env` to that run's agent process only. `sandbox.exec()` and hooks don't see it

Environment variables are also resolved automatically from `.sandcastle/.env` and `process.env` — no need to pass them to the API. The required variables depend on the **agent provider** (see `sandcastle init` output for details).

`.sandcastle/.env` must be a plain file: a symlink, a file with another hard link, or a `.sandcastle` that is a symlink fails the run.

## Related terms

- [Core concepts](./core-concepts.md): the agent
- [Agent sessions](./agent-sessions.md): `captureSessions`, and which providers resume and fork
- [Sandbox providers](./sandbox-providers.md): the sandbox provider's own `env`, and the native sandbox's logins
- [Init](./init.md): choosing an agent during [init](./glossary.md#init)
- [`run()` reference](./run.md#runoptions): the `agent` option
