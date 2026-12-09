# `createSandbox()`

`createSandbox()` and the types it takes and returns. [Reusable sandbox](./beyond-run.md#reusable-sandbox) teaches when to use one.

## `createSandbox()`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type { CreateSandboxOptions, Sandbox } from "@ai-hero/sandcastle";
// #endregion
declare function createSandbox(options: CreateSandboxOptions): Promise<Sandbox>;
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<typeof createSandbox, typeof sandcastle.createSandbox>;
// #endregion
```

Creates a [worktree](./where-commits-land.md#worktree) on `branch`, starts a sandbox on it, and runs its [hooks](./hooks.md) once. The sandbox stays up until you close it. See [reusable sandbox](./beyond-run.md#reusable-sandbox).

- **Parameters**: `options`, a [`CreateSandboxOptions`](#createsandboxoptions).
- **Returns**: a [`Sandbox`](#sandbox).
- **Errors**: rejects when `cwd` does not exist or is not a directory ([`CwdError`](./errors.md#cwderror)), or when a timeout is zero, negative or `NaN`. It also rejects when creating the worktree, copying `copyToWorktree`, starting the sandbox or a hook fails.

## `CreateSandboxOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  SandboxHooks,
  SandboxProvider,
  Timeouts,
} from "@ai-hero/sandcastle";
// #endregion
interface CreateSandboxOptions {
  readonly branch: string;
  readonly baseBranch?: string;
  readonly sandbox: SandboxProvider;
  readonly cwd?: string;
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
  CreateSandboxOptions,
  Omit<sandcastle.CreateSandboxOptions, "_test">
>;
// #endregion
```

The options of [`createSandbox()`](#createsandbox).

| Option           | Default                             | What it does                                                                                                                                                                           |
| ---------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branch`         | required                            | The branch the worktree checks out, the [source branch](./where-commits-land.md#source-branch-and-target-branch) of every run in the sandbox.                                          |
| `baseBranch`     | `HEAD`                              | The ref `branch` starts from when it does not exist yet. Ignored when it does.                                                                                                         |
| `sandbox`        | required                            | The [sandbox provider](./pieces-of-a-run.md#sandbox-provider).                                                                                                                         |
| `cwd`            | `process.cwd()`                     | The host repo directory. A relative path resolves against `process.cwd()`.                                                                                                             |
| `hooks`          | none                                | The [host hooks](./hooks.md#host-hooks) and [sandbox hooks](./hooks.md#sandbox-hooks). Each runs once: `host.onWorktreeReady` before the sandbox starts, the rest once it has started. |
| `copyToWorktree` | none                                | Host paths, relative to the repo, to copy into the worktree before the sandbox starts.                                                                                                 |
| `timeouts`       | see [`Timeouts`](./run.md#timeouts) | Timeouts for the built-in steps.                                                                                                                                                       |

## `Sandbox`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  CloseResult,
  ExecResult,
  SandboxExecOptions,
  SandboxRunOptions,
  SandboxRunResult,
} from "@ai-hero/sandcastle";
// #endregion
interface Sandbox {
  readonly branch: string;
  readonly worktreePath: string;
  readonly sandboxId?: string;
  run(options: SandboxRunOptions): Promise<SandboxRunResult>;
  exec(command: string, options?: SandboxExecOptions): Promise<ExecResult>;
  close(): Promise<CloseResult>;
  [Symbol.asyncDispose](): Promise<void>;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<Sandbox, Omit<sandcastle.Sandbox, "interactive">>;
// #endregion
```

The handle [`createSandbox()`](#createsandbox) and [`Worktree.createSandbox()`](./create-worktree.md#worktree) return. See [reusable sandbox](./beyond-run.md#reusable-sandbox).

| Member                    | What it does                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branch`                  | The branch the worktree is on.                                                                                                                                                                                                                                                                                    |
| `worktreePath`            | The host path of the worktree.                                                                                                                                                                                                                                                                                    |
| `sandboxId`               | The sandbox provider's id for the sandbox, so a process outside this one can address it. See below.                                                                                                                                                                                                               |
| `run(options)`            | Runs an agent in the sandbox, with a [`SandboxRunOptions`](#sandboxrunoptions), and resolves with a [`SandboxRunResult`](#sandboxrunresult).                                                                                                                                                                      |
| `exec(command, options?)` | Runs a shell command in the sandbox, with a [`SandboxExecOptions`](#sandboxexecoptions), and resolves with its [`ExecResult`](./sandbox-provider-api.md#execresult). A non-zero `exitCode` resolves; it does not reject.                                                                                          |
| `close()`                 | Tears the sandbox down and resolves with a [`CloseResult`](#closeresult). From `createSandbox()`, it also removes the worktree, unless it has uncommitted changes or git can't check it for them. From `Worktree.createSandbox()`, it leaves the worktree to [`Worktree.close()`](./create-worktree.md#worktree). |
| `[Symbol.asyncDispose]`   | Calls `close()`, so `await using` closes the sandbox when its block exits.                                                                                                                                                                                                                                        |

`sandboxId` by sandbox provider:

- `docker()` and `podman()`: the container name, as in `docker rm -f <sandboxId>`.
- `e2b()`, `vercel()`, `daytona()` and `modal()`: the provider's sandbox id.
- `cloudflare()`: the bridge's sandbox id, as in `DELETE /v1/sandboxes/<sandboxId>` on the bridge.
- `sprites()`: the Sprite's name.
- A custom sandbox provider: its handle's `sandboxId`.
- `noSandbox()`, `bwrap()` and `seatbelt()`: `undefined`. Their sandbox is a child process of this one.

## `SandboxRunOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  AgentProvider,
  ResumeSandboxRunResultOptions,
} from "@ai-hero/sandcastle";
// #endregion
interface SandboxRunOptions extends ResumeSandboxRunResultOptions {
  readonly agent: AgentProvider;
  readonly prompt?: string;
  readonly promptFile?: string;
  readonly maxIterations?: number;
  readonly resumeSession?: string;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<
  SandboxRunOptions,
  Omit<sandcastle.SandboxRunOptions, "forkSession">
>;
// #endregion
```

The options of [`Sandbox.run()`](#sandbox): the options of [`ResumeSandboxRunResultOptions`](#resumesandboxrunresultoptions), plus these. Each works as the [`RunOptions`](./run.md#runoptions) option of the same name.

| Option          | Default  |
| --------------- | -------- |
| `agent`         | required |
| `prompt`        | none     |
| `promptFile`    | none     |
| `maxIterations` | `1`      |
| `resumeSession` | none     |

`Sandbox.run()` rejects as [`run()`](./run.md#run) does on these options, its timeouts and its `signal`. After an abort, the sandbox stays usable: call `run()` again, or `close()`. See [reusable sandbox](./beyond-run.md#reusable-sandbox).

## `ResumeSandboxRunResultOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type { LoggingOption, PromptArgs } from "@ai-hero/sandcastle";
// #endregion
interface ResumeSandboxRunResultOptions {
  readonly promptArgs?: PromptArgs;
  readonly completionSignal?: string | string[];
  readonly idleTimeoutSeconds?: number;
  readonly completionTimeoutSeconds?: number;
  readonly name?: string;
  readonly logging?: LoggingOption;
  readonly signal?: AbortSignal;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<
  ResumeSandboxRunResultOptions,
  sandcastle.ResumeSandboxRunResultOptions
>;
// #endregion
```

The options of [`SandboxRunResult.resume()` and `fork()`](#sandboxrunresult), and part of [`SandboxRunOptions`](#sandboxrunoptions). Each works as the [`RunOptions`](./run.md#runoptions) option of the same name. See [session resume](./sessions-and-structured-output.md#session-resume).

## `SandboxRunResult`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
import type {
  IterationResult,
  ResumeSandboxRunResultOptions,
} from "@ai-hero/sandcastle";
// #endregion
interface SandboxRunResult {
  readonly iterations: IterationResult[];
  readonly completionSignal?: string;
  readonly stdout: string;
  readonly commits: { sha: string }[];
  readonly logFilePath?: string;
  readonly resume?: (
    prompt: string,
    options?: ResumeSandboxRunResultOptions,
  ) => Promise<SandboxRunResult>;
  readonly fork?: (
    prompt: string,
    options?: ResumeSandboxRunResultOptions,
  ) => Promise<SandboxRunResult>;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<SandboxRunResult, sandcastle.SandboxRunResult>;
// #endregion
```

What [`Sandbox.run()`](#sandbox) resolves with. Its fields hold what the [`RunResult`](./run.md#runresult) fields of the same name hold.

`resume` and `fork` run one more iteration in the same sandbox, on the last captured [agent session](./sessions-and-structured-output.md#agent-session): `resume` continues it, and `fork` continues a [session fork](./sessions-and-structured-output.md#session-resume) of it. They take a new inline prompt and a [`ResumeSandboxRunResultOptions`](#resumesandboxrunresultoptions). Each is present only when the agent provider can resume and a session id was captured.

## `SandboxExecOptions`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
// #endregion
interface SandboxExecOptions {
  readonly onLine?: (line: string) => void;
  readonly cwd?: string;
  readonly sudo?: boolean;
  readonly stdin?: string;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<SandboxExecOptions, sandcastle.SandboxExecOptions>;
// #endregion
```

The options of [`Sandbox.exec()`](#sandbox). See [reusable sandbox](./beyond-run.md#reusable-sandbox).

| Option   | Default                      | What it does                                                                                           |
| -------- | ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `onLine` | none                         | Called with each line of the command's stdout, as it arrives.                                          |
| `cwd`    | the sandbox's repo directory | The directory the command runs in.                                                                     |
| `sudo`   | `false`                      | Runs the command as root, when the sandbox provider supports it.                                       |
| `stdin`  | none                         | Text piped to the command's stdin, which then closes. It avoids the limit on the size of one argument. |

## `CloseResult`

```ts
// #region check
import type * as sandcastle from "@ai-hero/sandcastle";
// #endregion
interface CloseResult {
  readonly preservedWorktreePath?: string;
}
// #region check
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
true satisfies Equal<CloseResult, sandcastle.CloseResult>;
// #endregion
```

What [`Sandbox.close()`](#sandbox) and [`Worktree.close()`](./create-worktree.md#worktree) resolve with. `preservedWorktreePath` is the host path of the [worktree](./where-commits-land.md#worktree) when it had uncommitted changes, or git couldn't check it for them, and stayed on disk, and `undefined` otherwise. A sandbox from `Worktree.createSandbox()` always resolves with `undefined`, since it leaves the worktree in place.
