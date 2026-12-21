# `createWorktree()`

`createWorktree()` and the types it takes and returns. [A worktree that outlives its sandbox](./beyond-run.md#reusable-sandbox) teaches when to use one.

## `createWorktree()`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type { CreateWorktreeOptions, Worktree } from "@ai-hero/sandcastle";
// #endregion
declare function createWorktree(
  options: CreateWorktreeOptions,
): Promise<Worktree>;
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<typeof createWorktree, typeof sandcastle.createWorktree>;
// #endregion
```

Creates a [worktree](./where-commits-land.md#worktree) with no sandbox. It stays on disk until you close it. See [a worktree that outlives its sandbox](./beyond-run.md#reusable-sandbox).

- **Parameters**: `options`, a [`CreateWorktreeOptions`](#createworktreeoptions).
- **Returns**: a [`Worktree`](#worktree).
- **Errors**: rejects when `cwd` does not exist or is not a directory ([`CwdError`](./errors.md#cwderror)), when a timeout is zero, negative or `NaN`, when `branchStrategy` names a branch whose worktree [another run has open](./where-commits-land.md#branch-strategy), and when the worktree, the copy or a `host.onWorktreeReady` hook fails.

## `CreateWorktreeOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  SandboxHooks,
  Timeouts,
  WorktreeBranchStrategy,
} from "@ai-hero/sandcastle";
// #endregion
interface CreateWorktreeOptions {
  readonly branchStrategy: WorktreeBranchStrategy;
  readonly cwd?: string;
  readonly copyToWorktree?: string[];
  readonly hooks?: SandboxHooks;
  readonly timeouts?: Timeouts;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<CreateWorktreeOptions, sandcastle.CreateWorktreeOptions>;
// #endregion
```

The options of [`createWorktree()`](#createworktree).

| Option           | Default                             | What it does                                                                                                                                                                 |
| ---------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branchStrategy` | required                            | The [branch strategy](./where-commits-land.md#branch-strategy): `{ type: "branch", branch }` or `{ type: "merge-to-head" }`. Head is a type error, since it has no worktree. |
| `cwd`            | `process.cwd()`                     | The host repo directory. A relative path resolves against `process.cwd()`.                                                                                                   |
| `copyToWorktree` | none                                | Host paths, relative to the repo, to copy into the worktree when it is created.                                                                                              |
| `hooks`          | none                                | [Hooks](./hooks.md). Only `host.onWorktreeReady` runs, once the worktree exists. Pass the others to `Worktree.run()` or `Worktree.createSandbox()`.                          |
| `timeouts`       | see [`Timeouts`](./run.md#timeouts) | Timeouts for the built-in steps.                                                                                                                                             |

## `WorktreeBranchStrategy`

```ts
// #region imports
import type {
  MergeToHeadBranchStrategy,
  NamedBranchStrategy,
} from "@ai-hero/sandcastle";
// #endregion

type WorktreeBranchStrategy = MergeToHeadBranchStrategy | NamedBranchStrategy;

// #region check
import type { WorktreeBranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<WorktreeBranchStrategy, Source> = true;
// #endregion
```

The branch strategies [`createWorktree()`](#createworktree) accepts: a [`MergeToHeadBranchStrategy`](./branch-strategy-types.md#mergetoheadbranchstrategy) or a [`NamedBranchStrategy`](./branch-strategy-types.md#namedbranchstrategy). It is the type of the `branchStrategy` option on [`CreateWorktreeOptions`](#createworktreeoptions). It excludes the head branch strategy, which uses no worktree.

Learn: [Branch strategy](./where-commits-land.md#branch-strategy).

## `Worktree`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  CloseResult,
  Sandbox,
  WorktreeCreateSandboxOptions,
  WorktreeRunOptions,
  WorktreeRunResult,
} from "@ai-hero/sandcastle";
// #endregion
interface Worktree {
  readonly branch: string;
  readonly worktreePath: string;
  run(options: WorktreeRunOptions): Promise<WorktreeRunResult>;
  createSandbox(options: WorktreeCreateSandboxOptions): Promise<Sandbox>;
  close(): Promise<CloseResult>;
  [Symbol.asyncDispose](): Promise<void>;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<Worktree, Omit<sandcastle.Worktree, "interactive">>;
// #endregion
```

The handle [`createWorktree()`](#createworktree) returns. See [a worktree that outlives its sandbox](./beyond-run.md#reusable-sandbox).

| Member                   | What it does                                                                                                                                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branch`                 | The branch the worktree is on.                                                                                                                                                                                                                                                                     |
| `worktreePath`           | The host path of the worktree.                                                                                                                                                                                                                                                                     |
| `run(options)`           | Starts a sandbox on the worktree, runs an agent in it, and tears the sandbox down. It takes a [`WorktreeRunOptions`](#worktreerunoptions) and resolves with a [`WorktreeRunResult`](#worktreerunresult). The worktree stays.                                                                       |
| `createSandbox(options)` | Starts a sandbox on the worktree, with a [`WorktreeCreateSandboxOptions`](#worktreecreatesandboxoptions), and resolves with a [`Sandbox`](./create-sandbox.md#sandbox). Closing that sandbox leaves the worktree.                                                                                  |
| `close()`                | Removes the worktree and resolves with a [`CloseResult`](./create-sandbox.md#closeresult). A worktree with uncommitted changes, or one git can't check for them, stays on disk. Either way, a [branch](./where-commits-land.md#branch-strategy) worktree is free for another run once it resolves. |
| `[Symbol.asyncDispose]`  | Calls `close()`, so `await using` closes the worktree when its block exits.                                                                                                                                                                                                                        |

Under the merge-to-head branch strategy, each `run()` merges the agent's commits into the [target branch](./where-commits-land.md#source-branch-and-target-branch) before it resolves. The worktree's branch stays between calls. `close()` deletes that branch, unless it holds commits no other branch has.

## `WorktreeRunOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  AgentProvider,
  LoggingOption,
  PromptArgs,
  SandboxHooks,
  SandboxProvider,
} from "@ai-hero/sandcastle";
// #endregion
interface WorktreeRunOptions {
  readonly agent: AgentProvider;
  readonly sandbox: SandboxProvider;
  readonly prompt?: string;
  readonly promptFile?: string;
  readonly promptArgs?: PromptArgs;
  readonly maxIterations?: number;
  readonly completionSignal?: string | string[];
  readonly idleTimeoutSeconds?: number;
  readonly completionTimeoutSeconds?: number;
  readonly name?: string;
  readonly logging?: LoggingOption;
  readonly hooks?: SandboxHooks;
  readonly env?: Record<string, string>;
  readonly resumeSession?: string;
  readonly signal?: AbortSignal;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<WorktreeRunOptions, sandcastle.WorktreeRunOptions>;
// #endregion
```

The options of [`Worktree.run()`](#worktree). Each works as the [`RunOptions`](./run.md#runoptions) option of the same name, except `env`, and `hooks`, whose `host.onWorktreeReady` does not run.

| Option                     | Default                                   |
| -------------------------- | ----------------------------------------- |
| `agent`                    | required                                  |
| `sandbox`                  | required                                  |
| `prompt`                   | none                                      |
| `promptFile`               | none                                      |
| `promptArgs`               | none                                      |
| `maxIterations`            | `1`                                       |
| `completionSignal`         | `"<promise>COMPLETE</promise>"`           |
| `idleTimeoutSeconds`       | `600`                                     |
| `completionTimeoutSeconds` | `60`                                      |
| `name`                     | none                                      |
| `logging`                  | [log-to-file mode](./run-logs.md#run-log) |
| `hooks`                    | none                                      |
| `env`                      | none                                      |
| `resumeSession`            | none                                      |
| `signal`                   | none                                      |

`env` holds environment variables for the sandbox. They win over [provider `env`](./pieces-of-a-run.md#agent-logins-and-env) and `.sandcastle/.env` for the same keys.

`Worktree.run()` rejects as [`run()`](./run.md#run) does on these options, its timeouts and its `signal`. After an abort, the worktree stays on disk and the `Worktree` stays usable.

## `WorktreeRunResult`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type { IterationResult } from "@ai-hero/sandcastle";
// #endregion
interface WorktreeRunResult {
  readonly iterations: IterationResult[];
  readonly completionSignal?: string;
  readonly stdout: string;
  readonly commits: { sha: string }[];
  readonly branch: string;
  readonly logFilePath?: string;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<WorktreeRunResult, sandcastle.WorktreeRunResult>;
// #endregion
```

What [`Worktree.run()`](#worktree) resolves with. Its fields hold what the [`RunResult`](./run.md#runresult) fields of the same name hold. See [a worktree that outlives its sandbox](./beyond-run.md#reusable-sandbox).

## `WorktreeCreateSandboxOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  SandboxHooks,
  SandboxProvider,
  Timeouts,
} from "@ai-hero/sandcastle";
// #endregion
interface WorktreeCreateSandboxOptions {
  readonly sandbox: SandboxProvider;
  readonly hooks?: SandboxHooks;
  readonly copyToWorktree?: string[];
  readonly timeouts?: Timeouts;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<
  WorktreeCreateSandboxOptions,
  Omit<sandcastle.WorktreeCreateSandboxOptions, "_test">
>;
// #endregion
```

The options of [`Worktree.createSandbox()`](#worktree). Each works as the [`CreateSandboxOptions`](./create-sandbox.md#createsandboxoptions) option of the same name, except `hooks`, whose `host.onWorktreeReady` does not run. See [a worktree that outlives its sandbox](./beyond-run.md#reusable-sandbox).

| Option           | Default                             |
| ---------------- | ----------------------------------- |
| `sandbox`        | required                            |
| `hooks`          | none                                |
| `copyToWorktree` | none                                |
| `timeouts`       | see [`Timeouts`](./run.md#timeouts) |
