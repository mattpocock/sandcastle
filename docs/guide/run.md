# `run()`

`run()` and the types it takes and returns. [The pieces of a run](./pieces-of-a-run.md) teaches what a run is.

## `run()`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  AgentProvider,
  OutputObjectDefinition,
  OutputStringDefinition,
  RunOptions,
  RunResult,
} from "@ai-hero/sandcastle";
// #endregion
declare function run<T, A extends AgentProvider>(
  options: RunOptions<A> & { output: OutputObjectDefinition<T> },
): Promise<RunResult & { output: T }>;
declare function run<A extends AgentProvider>(
  options: RunOptions<A> & { output: OutputStringDefinition },
): Promise<RunResult & { output: string }>;
declare function run<A extends AgentProvider>(
  options: RunOptions<A>,
): Promise<RunResult>;
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<typeof run, typeof sandcastle.run>;
// #endregion
```

Creates a sandbox, runs the agent in it for up to `maxIterations` iterations, and tears the sandbox down.

- **Parameters**: `options`, a [`RunOptions`](#runoptions).
- **Returns**: a [`RunResult`](#runresult). With `output` set, the result's `output` holds the [structured output](./sessions-and-structured-output.md#structured-output): the parsed object for `Output.object()`, the string for `Output.string()`.
- **Errors**: `run()` rejects before it creates the sandbox when:
  - `prompt` and `promptFile` are both set, or neither is;
  - `promptFile` can't be read;
  - `promptArgs` is set with an inline `prompt`, or overrides a [built-in prompt argument](./prompts.md#built-in-prompt-arguments);
  - `cwd` does not exist or is not a directory ([`CwdError`](./errors.md#cwderror));
  - the branch strategy is head, passed or by default, and the sandbox provider is isolated or `copyToWorktree` is set;
  - the branch strategy names a branch whose worktree [another run has open](./where-commits-land.md#branch-strategy);
  - `resumeSession` is set with `maxIterations` above `1`, or with an agent provider that can't resume, or its session file is missing on the host;
  - `output` is set with `maxIterations` other than `1`, or its tag is missing from the prompt;
  - `output.maxRetries` is not a non-negative integer, or is above `0` with an agent provider that can't resume;
  - a timeout option is zero, negative or `NaN`;
  - `signal` is already aborted.

  During the run, it rejects with `signal.reason` when `signal` aborts. It rejects with [`AgentError`](./errors.md#agenterror) when the agent fails. It rejects when the agent produces no output for `idleTimeoutSeconds`. It rejects with [`StructuredOutputError`](./structured-output-api.md#structuredoutputerror) when `output` can't be parsed.

## `RunOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  AgentProvider,
  BranchStrategy,
  LoggingOption,
  OutputDefinition,
  PromptArgs,
  SandboxHooks,
  SandboxProvider,
  Timeouts,
} from "@ai-hero/sandcastle";
// #endregion
interface RunOptions<A extends AgentProvider = AgentProvider> {
  readonly agent: A;
  readonly sandbox: SandboxProvider;
  readonly cwd?: string;
  readonly prompt?: string;
  readonly promptFile?: string;
  readonly promptArgs?: PromptArgs;
  readonly maxIterations?: number;
  readonly completionSignal?: string | string[];
  readonly idleTimeoutSeconds?: number;
  readonly completionTimeoutSeconds?: number;
  readonly branchStrategy?: BranchStrategy;
  readonly copyToWorktree?: string[];
  readonly hooks?: SandboxHooks;
  readonly name?: string;
  readonly logging?: LoggingOption;
  readonly resumeSession?: string;
  readonly output?: OutputDefinition;
  readonly signal?: AbortSignal;
  readonly timeouts?: Timeouts;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<RunOptions, Omit<sandcastle.RunOptions, "forkSession">>;
// #endregion
```

The options of [`run()`](#run).

| Option                     | Default                                           | What it does                                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent`                    | required                                          | The [agent provider](./pieces-of-a-run.md#agent-provider).                                                                                                                                                                                                                    |
| `sandbox`                  | required                                          | The [sandbox provider](./pieces-of-a-run.md#sandbox-provider).                                                                                                                                                                                                                |
| `cwd`                      | `process.cwd()`                                   | The host repo directory. Sandcastle finds the [config directory](./pieces-of-a-run.md#config-directory) here and runs git here. A relative path resolves against `process.cwd()`.                                                                                             |
| `prompt`                   | none                                              | An [inline prompt](./prompts.md#prompt-template). Set this or `promptFile`.                                                                                                                                                                                                   |
| `promptFile`               | none                                              | The path of a [prompt template](./prompts.md#prompt-template). It resolves against `process.cwd()`, not `cwd`. Set this or `prompt`.                                                                                                                                          |
| `promptArgs`               | none                                              | The [prompt arguments](./prompts.md#prompt-arguments) for the prompt template.                                                                                                                                                                                                |
| `maxIterations`            | `1`                                               | The most [iterations](./pieces-of-a-run.md#iteration) the run takes.                                                                                                                                                                                                          |
| `completionSignal`         | `"<promise>COMPLETE</promise>"`                   | The [completion signal](./loops-tasks-and-timeouts.md#completion-signal): one string, or an array of them. The loop stops after any iteration whose output holds one. `completionSignal` in [`RunResult`](#runresult) holds the first, in array order, that the output holds. |
| `idleTimeoutSeconds`       | `600`                                             | The [idle timeout](./loops-tasks-and-timeouts.md#idle-timeout): how long the agent may produce no output before the run fails. Each output event restarts it.                                                                                                                 |
| `completionTimeoutSeconds` | `60`                                              | The [completion timeout](./loops-tasks-and-timeouts.md#idle-timeout): how long the agent may produce no output after the completion signal before the iteration ends successfully.                                                                                            |
| `branchStrategy`           | `{ type: "head" }` or `{ type: "merge-to-head" }` | The [branch strategy](./where-commits-land.md#branch-strategy). The default depends on the sandbox provider's kind.                                                                                                                                                           |
| `copyToWorktree`           | none                                              | Host paths, relative to the repo, to copy into the [worktree](./where-commits-land.md#worktree) before the sandbox starts. Not allowed with the head branch strategy.                                                                                                         |
| `hooks`                    | none                                              | The [host hooks](./hooks.md#host-hooks) and [sandbox hooks](./hooks.md#sandbox-hooks).                                                                                                                                                                                        |
| `name`                     | none                                              | A display name, shown as a prefix in the [run log](./run-logs.md#run-log).                                                                                                                                                                                                    |
| `logging`                  | [log-to-file mode](./run-logs.md#run-log)         | Where progress goes: a [`LoggingOption`](#loggingoption).                                                                                                                                                                                                                     |
| `resumeSession`            | none                                              | The id of an [agent session](./sessions-and-structured-output.md#session-resume) to resume in the first iteration.                                                                                                                                                            |
| `output`                   | none                                              | The [structured output](./sessions-and-structured-output.md#structured-output) to read from the agent's output: `Output.object()` or `Output.string()`.                                                                                                                       |
| `signal`                   | none                                              | An `AbortSignal` that [cancels the run](./loops-tasks-and-timeouts.md#idle-timeout). Aborting it kills the agent process and stops the hooks. A worktree stays on disk.                                                                                                       |
| `timeouts`                 | see [`Timeouts`](#timeouts)                       | Timeouts for the built-in steps of the run.                                                                                                                                                                                                                                   |

## `RunResult`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type { IterationResult } from "@ai-hero/sandcastle";
type ResumeRunResultOptions = NonNullable<
  Parameters<NonNullable<sandcastle.RunResult["resume"]>>[1]
>;
// #endregion
interface RunResult {
  readonly iterations: IterationResult[];
  readonly completionSignal?: string;
  readonly stdout: string;
  readonly commits: { sha: string }[];
  readonly branch: string;
  readonly logFilePath?: string;
  readonly preservedWorktreePath?: string;
  readonly resume?: (
    prompt: string,
    options?: ResumeRunResultOptions,
  ) => Promise<RunResult>;
  readonly fork?: (
    prompt: string,
    options?: ResumeRunResultOptions,
  ) => Promise<RunResult>;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<RunResult, sandcastle.RunResult>;
// #endregion
```

What [`run()`](#run) resolves with.

| Field                   | What it holds                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iterations`            | One [`IterationResult`](#iterationresult) per [iteration](./pieces-of-a-run.md#iteration) the run took.                                                             |
| `completionSignal`      | The [completion signal](./loops-tasks-and-timeouts.md#completion-signal) that stopped the loop, or `undefined` if none did.                                         |
| `stdout`                | The agent's output from every iteration.                                                                                                                            |
| `commits`               | The SHA of each commit the agent made.                                                                                                                              |
| `branch`                | The branch the commits are on: the named branch under `{ type: "branch" }`, otherwise the [target branch](./where-commits-land.md#source-branch-and-target-branch). |
| `logFilePath`           | The path of the [run log](./run-logs.md#run-log), in log-to-file mode only.                                                                                         |
| `preservedWorktreePath` | The host path of the worktree, when the run succeeded but left uncommitted changes in it, or git couldn't check it for changes or remove it.                        |
| `resume`                | Runs one more iteration that [resumes](./sessions-and-structured-output.md#session-resume) the last captured agent session.                                         |
| `fork`                  | Runs one more iteration on a [session fork](./sessions-and-structured-output.md#session-resume) of the last captured agent session.                                 |

`resume` and `fork` take a new inline prompt and, optionally, these options of `run()`: `cwd`, `promptArgs`, `completionSignal`, `idleTimeoutSeconds`, `completionTimeoutSeconds`, `branchStrategy`, `copyToWorktree`, `hooks`, `name`, `logging`, `output`, `signal` and `timeouts`. Any option you don't pass carries over from the first run, except `promptArgs` and `output`, which reset. To read structured output from the follow-up, pass `output` again, and ask for its tag in the new prompt.

Both reject when the last iteration captured no session id, or when the agent provider can't resume. `fork` also rejects with [`ForkNotSupportedError`](./errors.md#forknotsupportederror) when the agent provider can't fork.

## `IterationResult`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type { ContextWindow, IterationUsage } from "@ai-hero/sandcastle";
// #endregion
interface IterationResult {
  readonly sessionId?: string;
  readonly sessionFilePath?: string;
  readonly usage?: IterationUsage;
  readonly contextWindow?: ContextWindow;
  readonly stopReason:
    | "completion-signal"
    | "max-turns"
    | "max-budget"
    | "exited";
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<IterationResult, sandcastle.IterationResult>;
// #endregion
```

One [iteration](./pieces-of-a-run.md#iteration) of a run.

| Field             | What it holds                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sessionId`       | The id of the iteration's [agent session](./sessions-and-structured-output.md#agent-session), or `undefined` when the agent provider reports none.                             |
| `sessionFilePath` | The host path of the [captured](./sessions-and-structured-output.md#agent-session) session file, or `undefined` when capture is off.                                           |
| `usage`           | The token counts of the session's last assistant message, an [`IterationUsage`](#iterationusage). `undefined` when capture is off, or when the agent provider can't read them. |
| `contextWindow`   | How full the context window got, a [`ContextWindow`](#contextwindow). `undefined` when the agent reports no per-call figure.                                                   |
| `stopReason`      | Why the iteration ended. See below.                                                                                                                                            |

`stopReason` is one of:

- `"completion-signal"`: the agent's output held the [completion signal](./loops-tasks-and-timeouts.md#completion-signal), so the run stopped after this iteration.
- `"max-turns"`: Claude Code stopped at its turn limit, [`maxTurns`](./agent-provider-api.md#claudecodeoptions), before outputting the signal. The next iteration starts, if `maxIterations` allows one.
- `"max-budget"`: Claude Code stopped at its spending limit, [`maxBudgetUsd`](./agent-provider-api.md#claudecodeoptions), before outputting the signal. The next iteration starts, if `maxIterations` allows one.
- `"exited"`: the agent exited on its own without the signal. The next iteration starts, if `maxIterations` allows one.

## `IterationUsage`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
// #endregion
interface IterationUsage {
  readonly inputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly outputTokens: number;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<IterationUsage, sandcastle.IterationUsage>;
// #endregion
```

The token counts of an [iteration](./pieces-of-a-run.md#iteration)'s last assistant message, read from its [captured agent session](./sessions-and-structured-output.md#agent-session).

| Field                      | What it holds                           |
| -------------------------- | --------------------------------------- |
| `inputTokens`              | The input tokens the message used.      |
| `cacheCreationInputTokens` | The tokens written to the prompt cache. |
| `cacheReadInputTokens`     | The tokens read from the prompt cache.  |
| `outputTokens`             | The output tokens the message produced. |

## `ContextWindow`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
// #endregion
interface ContextWindow {
  readonly tokens: number;
  readonly limit?: number;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<ContextWindow, sandcastle.ContextWindow>;
// #endregion
```

The input tokens of an [iteration](./pieces-of-a-run.md#iteration)'s last model call. After a run, Sandcastle prints it for each iteration as `Context window: NNNk`.

| Field    | What it holds                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------ |
| `tokens` | The input tokens of the last model call, cached and uncached together. It is never a total for a turn. |
| `limit`  | The size of the model's context window, only when the agent reports it. Only `codex()` does.           |

Where the figure comes from depends on the [agent provider](./pieces-of-a-run.md#agent-provider):

- `claudeCode()`, `pi()`, `opencode()` and `copilot()` read it from the agent's output, on any sandbox.
- `codex()` reads it from its captured session, so it needs a bind-mount sandbox provider and `captureSessions` on.
- `cursor()` reports only a total for a turn, so its `contextWindow` is `undefined`.
- `vibe()` reports only totals for a run or a session, so its `contextWindow` is `undefined`.

## `Timeouts`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
// #endregion
interface Timeouts {
  readonly worktreeCreationMs?: number;
  readonly copyToWorktreeMs?: number;
  readonly gitSetupMs?: number;
  readonly commitCollectionMs?: number;
  readonly mergeToHostMs?: number;
  readonly promptExpansionMs?: number;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<Timeouts, sandcastle.Timeouts>;
// #endregion
```

Timeouts in milliseconds for the built-in steps of [`run()`](#run), [`createSandbox()`](./create-sandbox.md#createsandbox) and [`createWorktree()`](./create-worktree.md#createworktree), which set up the [worktree](./where-commits-land.md#worktree). A key left out keeps its default. Each value must be a positive number, or the call rejects before it starts.

| Key                  | Default  | The step it limits                                                                                                                                                                                                                                                                                                                               |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worktreeCreationMs` | `30_000` | Creating the worktree, a full checkout of the source branch, which a slow disk or large files can make slow. It also limits the prune of stale worktrees that runs first. When a worktree is reused, its `git fetch` from `origin` gets a third of this, at most 10 s; a fetch still going then is stopped, and the worktree is reused as it is. |
| `copyToWorktreeMs`   | `60_000` | Copying the `copyToWorktree` paths into the worktree.                                                                                                                                                                                                                                                                                            |
| `gitSetupMs`         | `10_000` | Each git setup command in the sandbox.                                                                                                                                                                                                                                                                                                           |
| `commitCollectionMs` | `30_000` | Collecting the commits the agent made.                                                                                                                                                                                                                                                                                                           |
| `mergeToHostMs`      | `30_000` | Merging the source branch into the target branch, under the merge-to-head branch strategy.                                                                                                                                                                                                                                                       |
| `promptExpansionMs`  | `30_000` | Each [shell expression](./prompts.md#shell-expressions) of a prompt template. One that runs longer fails with `PromptExpansionTimeoutError`, whose `timeoutMs` is this value.                                                                                                                                                                    |

## `LoggingOption`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type { AgentStreamEvent } from "@ai-hero/sandcastle";
// #endregion
type LoggingOption =
  | {
      readonly type: "file";
      readonly path: string;
      readonly onAgentStreamEvent?: (event: AgentStreamEvent) => void;
      readonly verbose?: boolean;
      readonly timestamps?: boolean;
    }
  | {
      readonly type: "stdout";
      readonly verbose?: boolean;
    };
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<LoggingOption, sandcastle.LoggingOption>;
// #endregion
```

Where a run's progress and the agent's output go. Learn: [Run log](./run-logs.md#run-log).

- `{ type: "file", path }` selects [log-to-file mode](./run-logs.md#run-log), with the run log at `path`.
- `{ type: "stdout" }` selects [terminal mode](./run-logs.md#run-log).
- `onAgentStreamEvent`, in log-to-file mode only, receives each agent stream event: a text chunk, a tool call or a raw output line. Sandcastle swallows any error it throws.
- `verbose: true` also writes every raw output line of the agent: to the run log in log-to-file mode, and to stdout in terminal mode. It defaults to `false`.
- `timestamps: true`, in log-to-file mode only, starts every line of the run log with a UTC ISO-8601 timestamp, such as `2026-01-01T12:00:00.000Z `. A line the agent streams in several chunks is stamped once. It defaults to `false`.
