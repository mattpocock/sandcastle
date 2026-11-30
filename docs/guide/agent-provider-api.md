# Agent provider API

Every agent provider factory, its options type, and the `AgentProvider` type they return. All are exported from `@ai-hero/sandcastle`. [Agent provider](./pieces-of-a-run.md#agent-provider) explains what an agent provider is. [Agent providers](./agent-providers.md) links each one's Guide.

Every factory takes the same two parameters:

- `model`: the model string the agent's CLI receives.
- `options`: optional, and specific to the factory.

## `claudeCode()`

```ts
// #region imports
import { claudeCode } from "@ai-hero/sandcastle";
import type { AgentProvider, ClaudeCodeOptions } from "@ai-hero/sandcastle";
// #endregion

claudeCode satisfies (
  model: string,
  options?: ClaudeCodeOptions,
) => AgentProvider;
```

Returns an [`AgentProvider`](#agentprovider) for Claude Code. Each iteration runs `claude --print` with `--model <model>`. The prompt goes in on stdin.

It passes `--dangerously-skip-permissions`, unless [`permissionMode`](#claudecodeoptions) is set. [Run Sandcastle with Claude Code](./guide-claude-code.md) sets it up. See [Agent provider](./pieces-of-a-run.md#agent-provider).

## `ClaudeCodeOptions`

```ts
// #region imports
import type { ClaudeCodeOptions as Exported } from "@ai-hero/sandcastle";
// #endregion

interface ClaudeCodeOptions {
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
  readonly env?: Record<string, string>;
  readonly captureSessions?: boolean;
  readonly sessionStorage?: {
    readonly hostProjectsDir?: string;
    readonly sandboxProjectsDir?: string;
  };
  readonly permissionMode?:
    | "default"
    | "acceptEdits"
    | "plan"
    | "auto"
    | "dontAsk"
    | "bypassPermissions";
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<ClaudeCodeOptions, Exported> = true;
// #endregion
```

The options of [`claudeCode()`](#claudecode).

| Option            | Default | Description                                                                                                                                                                                                                                                                               |
| ----------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`          | —       | Passed as `--effort`.                                                                                                                                                                                                                                                                     |
| `env`             | `{}`    | Environment variables for the agent. See [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env).                                                                                                                                                                               |
| `captureSessions` | `true`  | Copies the [agent session](./sessions-and-structured-output.md#agent-session) to the host after each iteration in a bind-mount sandbox. A failed copy fails the run. Subagent transcripts under `<session-id>/subagents/` are copied too, and a failed subagent copy only logs a warning. |
| `sessionStorage`  | —       | Overrides the directory that holds Claude Code's projects, on the host (`hostProjectsDir`) and in the sandbox (`sandboxProjectsDir`). The host default is `~/.claude/projects`, where each session is `<encoded-path>/<session-id>.jsonl`.                                                |
| `permissionMode`  | —       | Passed as `--permission-mode`, in place of `--dangerously-skip-permissions`. `"auto"` lets Claude Code approve or deny each tool call itself, with no bypass.                                                                                                                             |

## `codex()`

```ts
// #region imports
import { codex } from "@ai-hero/sandcastle";
import type { AgentProvider, CodexOptions } from "@ai-hero/sandcastle";
// #endregion

codex satisfies (model: string, options?: CodexOptions) => AgentProvider;
```

Returns an [`AgentProvider`](#agentprovider) for Codex. Each iteration runs `codex exec --json` with `-m <model>`. The prompt goes in on stdin.

It passes `--dangerously-bypass-approvals-and-sandbox`, unless [`approvalsReviewer`](#codexoptions) is `"auto_review"`. [Run Sandcastle with Codex](./guide-codex.md) sets it up. See [Agent provider](./pieces-of-a-run.md#agent-provider).

## `CodexOptions`

```ts
// #region imports
import type { CodexOptions as Exported } from "@ai-hero/sandcastle";
// #endregion

interface CodexOptions {
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
  readonly env?: Record<string, string>;
  readonly captureSessions?: boolean;
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxSessionsDir?: string;
  };
  readonly approvalsReviewer?: "user" | "auto_review";
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<CodexOptions, Exported> = true;
// #endregion
```

The options of [`codex()`](#codex).

| Option              | Default | Description                                                                                                                                                                                                                                         |
| ------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`            | —       | Passed as Codex's `model_reasoning_effort` config.                                                                                                                                                                                                  |
| `env`               | `{}`    | Environment variables for the agent. See [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env).                                                                                                                                         |
| `captureSessions`   | `true`  | Copies the [agent session](./sessions-and-structured-output.md#agent-session) to the host after each iteration in a bind-mount sandbox. A failed copy fails the run.                                                                                |
| `sessionStorage`    | —       | Overrides the directory that holds Codex's sessions, on the host (`hostSessionsDir`) and in the sandbox (`sandboxSessionsDir`). The host default is `~/.codex/sessions`, where each session is `YYYY/MM/DD/rollout-*-<session-id>.jsonl`.           |
| `approvalsReviewer` | —       | `"auto_review"` replaces `--dangerously-bypass-approvals-and-sandbox` with `-a on-request -s danger-full-access`, and sets Codex's `approvals_reviewer` config. Codex's reviewer agent then judges each approval request. `"user"` changes nothing. |

## `copilot()`

```ts
// #region imports
import { copilot } from "@ai-hero/sandcastle";
import type { AgentProvider, CopilotOptions } from "@ai-hero/sandcastle";
// #endregion

copilot satisfies (model: string, options?: CopilotOptions) => AgentProvider;
```

Returns an [`AgentProvider`](#agentprovider) for GitHub Copilot CLI. Each iteration runs `copilot -p <prompt> --allow-all-tools` with `--model <model>`. [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md) sets it up. See [Agent provider](./pieces-of-a-run.md#agent-provider).

The prompt is a command-line argument, so it has a limit of 122,880 bytes. A longer prompt throws an `Error` before the agent starts.

A [session fork](./sessions-and-structured-output.md#session-resume) throws `ForkNotSupportedError`, because Copilot CLI cannot fork an agent session.

## `CopilotOptions`

```ts
// #region imports
import type { CopilotOptions as Exported } from "@ai-hero/sandcastle";
// #endregion

interface CopilotOptions {
  readonly effort?: "low" | "medium" | "high";
  readonly env?: Record<string, string>;
  readonly captureSessions?: boolean;
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxSessionsDir?: string;
  };
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<CopilotOptions, Exported> = true;
// #endregion
```

The options of [`copilot()`](#copilot).

| Option            | Default | Description                                                                                                                                                                                                                  |
| ----------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`          | —       | Passed as `--effort`.                                                                                                                                                                                                        |
| `env`             | `{}`    | Environment variables for the agent. See [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env).                                                                                                                  |
| `captureSessions` | `true`  | Copies the [agent session](./sessions-and-structured-output.md#agent-session) to the host after each iteration in a bind-mount sandbox. A failed copy fails the run.                                                         |
| `sessionStorage`  | —       | Overrides Copilot's `session-state` directory, on the host (`hostSessionsDir`) and in the sandbox (`sandboxSessionsDir`). The host default is `~/.copilot/session-state`, where each session is `<session-id>/events.jsonl`. |

## `cursor()`

```ts
// #region imports
import { cursor } from "@ai-hero/sandcastle";
import type { AgentProvider, CursorOptions } from "@ai-hero/sandcastle";
// #endregion

cursor satisfies (model: string, options?: CursorOptions) => AgentProvider;
```

Returns an [`AgentProvider`](#agentprovider) for Cursor's CLI. Each iteration runs `agent --print --force <prompt>` with `--model <model>`. [Run Sandcastle with Cursor](./guide-cursor.md) sets it up. See [Agent provider](./pieces-of-a-run.md#agent-provider).

The prompt is a command-line argument, so it has a limit of 122,880 bytes. A longer prompt throws an `Error` before the agent starts.

A [session fork](./sessions-and-structured-output.md#session-resume) throws `ForkNotSupportedError`, because Cursor's CLI cannot fork an agent session.

## `CursorOptions`

```ts
// #region imports
import type { CursorOptions as Exported } from "@ai-hero/sandcastle";
// #endregion

interface CursorOptions {
  readonly env?: Record<string, string>;
  readonly captureSessions?: boolean;
  readonly sessionStorage?: {
    readonly hostChatsDir?: string;
    readonly sandboxChatsDir?: string;
  };
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<CursorOptions, Exported> = true;
// #endregion
```

The options of [`cursor()`](#cursor).

| Option            | Default | Description                                                                                                                                                                                                             |
| ----------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`             | `{}`    | Environment variables for the agent. See [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env).                                                                                                             |
| `captureSessions` | `true`  | Copies the [agent session](./sessions-and-structured-output.md#agent-session) to the host after each iteration in a bind-mount sandbox. A failed copy fails the run.                                                    |
| `sessionStorage`  | —       | Overrides Cursor's `chats` directory, on the host (`hostChatsDir`) and in the sandbox (`sandboxChatsDir`). The host default is `~/.cursor/chats`, where each chat is an SQLite file, `<md5-of-cwd>/<chat-id>/store.db`. |

## `opencode()`

```ts
// #region imports
import { opencode } from "@ai-hero/sandcastle";
import type { AgentProvider, OpenCodeOptions } from "@ai-hero/sandcastle";
// #endregion

opencode satisfies (model: string, options?: OpenCodeOptions) => AgentProvider;
```

Returns an [`AgentProvider`](#agentprovider) for OpenCode. Each iteration runs `opencode run --format json --dangerously-skip-permissions <prompt>` with `--model <model>`. [Run Sandcastle with OpenCode](./guide-opencode.md) sets it up. See [Agent provider](./pieces-of-a-run.md#agent-provider).

## `OpenCodeOptions`

```ts
// #region imports
import type { OpenCodeOptions as Exported } from "@ai-hero/sandcastle";
// #endregion

interface OpenCodeOptions {
  readonly variant?: string;
  readonly agent?: string;
  readonly env?: Record<string, string>;
  readonly captureSessions?: boolean;
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxExportDir?: string;
  };
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<OpenCodeOptions, Exported> = true;
// #endregion
```

The options of [`opencode()`](#opencode).

| Option            | Default | Description                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `variant`         | —       | Passed as `--variant`: the model's reasoning effort, such as `"high"` or `"minimal"`.                                                                                                                                                                                                                                                                                                |
| `agent`           | —       | Passed as `--agent`: the mode OpenCode runs in (OpenCode calls it an agent), such as `"build"` or `"plan"`. It is not the `sandcastle init --agent` flag.                                                                                                                                                                                                                            |
| `env`             | `{}`    | Environment variables for the agent. See [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env).                                                                                                                                                                                                                                                                          |
| `captureSessions` | `true`  | Copies the [agent session](./sessions-and-structured-output.md#agent-session) to the host after each iteration in a bind-mount sandbox. A failed copy fails the run.                                                                                                                                                                                                                 |
| `sessionStorage`  | —       | Overrides the directory that holds exported sessions on the host (`hostSessionsDir`), and the directory the export is written to in the sandbox (`sandboxExportDir`). OpenCode keeps sessions in a database, so Sandcastle runs `opencode export <id>` in the sandbox. The host default is `~/.local/share/opencode/sandcastle-sessions`, where each session is `<session-id>.json`. |

## `pi()`

```ts
// #region imports
import { pi } from "@ai-hero/sandcastle";
import type { AgentProvider, PiOptions } from "@ai-hero/sandcastle";
// #endregion

pi satisfies (model: string, options?: PiOptions) => AgentProvider;
```

Returns an [`AgentProvider`](#agentprovider) for Pi. Each iteration runs `pi -p --mode json` with `--model <model>`. The prompt goes in on stdin. [Run Sandcastle with Pi](./guide-pi.md) sets it up. See [Agent provider](./pieces-of-a-run.md#agent-provider).

## `PiOptions`

```ts
// #region imports
import type { PiOptions as Exported } from "@ai-hero/sandcastle";
// #endregion

interface PiOptions {
  readonly thinking?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
  readonly env?: Record<string, string>;
  readonly captureSessions?: boolean;
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxSessionsDir?: string;
  };
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<PiOptions, Exported> = true;
// #endregion
```

The options of [`pi()`](#pi).

| Option            | Default | Description                                                                                                                                                                                                                                        |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `thinking`        | —       | Passed as `--thinking`. Without it, Pi uses its own default, `medium`. [Run Sandcastle with Pi](./guide-pi.md) covers models that reject it.                                                                                                       |
| `env`             | `{}`    | Environment variables for the agent. See [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env).                                                                                                                                        |
| `captureSessions` | `true`  | Copies the [agent session](./sessions-and-structured-output.md#agent-session) to the host after each iteration in a bind-mount sandbox. A failed copy fails the run.                                                                               |
| `sessionStorage`  | —       | Overrides the directory that holds Pi's sessions, on the host (`hostSessionsDir`) and in the sandbox (`sandboxSessionsDir`). The host default is `~/.pi/agent/sessions`, where each session is `--<encoded-cwd>--/<timestamp>_<session-id>.jsonl`. |

## `AgentProvider`

```ts
// #region imports
import type {
  AgentCommandOptions,
  AgentProvider as Exported,
  PrintCommand,
} from "@ai-hero/sandcastle";
// #endregion

interface AgentProvider {
  readonly name: string;
  readonly env: Record<string, string>;
  readonly captureSessions: boolean;
  buildPrintCommand(options: AgentCommandOptions): PrintCommand;
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<
  AgentProvider,
  Pick<Exported, keyof AgentProvider>
> = true;
// #endregion
```

What every agent provider factory returns. The `agent` option of [`run()`](./run.md#runoptions) takes it. See [Agent provider](./pieces-of-a-run.md#agent-provider).

- `name`: the agent's name, such as `"claude-code"` or `"codex"`.
- `env`: the factory's `env` option, or `{}`.
- `captureSessions`: the factory's `captureSessions` option, or `true`.
- `buildPrintCommand()`: builds the shell command for one iteration.

The type has more members, which read the agent's output and move its agent sessions. Sandcastle calls them; your code does not.

## `AgentCommandOptions`

```ts
// #region imports
import type { AgentCommandOptions as Exported } from "@ai-hero/sandcastle";
// #endregion

interface AgentCommandOptions {
  readonly prompt: string;
  readonly dangerouslySkipPermissions: boolean;
  readonly resumeSession?: string;
  readonly forkSession?: boolean;
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<AgentCommandOptions, Exported> = true;
// #endregion
```

What Sandcastle passes to [`buildPrintCommand()`](#agentprovider) for one iteration.

- `prompt`: the fully resolved prompt, after prompt argument substitution and prompt expansion.
- `dangerouslySkipPermissions`: whether the agent skips its permission prompts. Sandcastle always passes `true`.
- `resumeSession`: the ID of the agent session to continue. See [Session resume](./sessions-and-structured-output.md#session-resume).
- `forkSession`: `true` to fork `resumeSession` instead of continuing it. See [Session fork](./sessions-and-structured-output.md#session-resume).

## `PrintCommand`

```ts
// #region imports
import type { PrintCommand as Exported } from "@ai-hero/sandcastle";
// #endregion

interface PrintCommand {
  readonly command: string;
  readonly stdin?: string;
}

// #region check
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
export const same: Same<PrintCommand, Exported> = true;
// #endregion
```

What [`buildPrintCommand()`](#agentprovider) returns: the shell command that runs the agent for one iteration. See [Agent provider](./pieces-of-a-run.md#agent-provider).

- `command`: the shell command the sandbox provider runs.
- `stdin`: text piped to the command's stdin. `claudeCode()`, `codex()` and `pi()` pass the prompt here. A prompt on stdin isn't bound by Linux's 128 KB limit on one command-line argument.
