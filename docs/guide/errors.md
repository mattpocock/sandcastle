# Errors

The error types Sandcastle exports, so your code can tell one failure from another. [`StructuredOutputError`](./structured-output-api.md#structuredoutputerror) sits with the structured output API.

## `AgentError`

```ts
interface AgentError extends Error {
  readonly _tag: "AgentError";
  readonly message: string;
  readonly preservedWorktreePath?: string;
  readonly commits?: { sha: string }[];
  readonly sessionId?: string;
  readonly sessionFilePath?: string;
}

// #region check
import type { AgentError as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<AgentError, Source> = true;
// #endregion
```

The agent failed: it exited with a non-zero code, or its stream reported an error, such as a dropped connection to its model. `run()`, `sandbox.run()` and `wt.run()` reject with it. `message` holds what the agent reported, followed by its stderr when that says something else, such as a warning. `preservedWorktreePath` is the host path of the [worktree](./where-commits-land.md#worktree), when Sandcastle kept it on disk.

`commits` lists the commits the run made before the agent failed, oldest first, each by its SHA, like [`RunResult`](./run.md#runresult)'s `commits`. An agent can commit and then fail, so the work may be on the branch even though the run failed. Merge-to-head skips the merge, so the commits are on the temporary branch and your current branch is unchanged. `commits` is empty when the agent made none, and absent when Sandcastle couldn't read them. It is a class, so `error instanceof AgentError` matches it.

`sessionId` is the id of the failed iteration's [agent session](./sessions-and-structured-output.md#agent-session), set when Sandcastle captured the session to the host. Pass it to [`run()`](./run.md#run) as `resumeSession` to continue it. `sessionFilePath` is the host path of the captured session file. Both are absent when the agent reported no session, or one whose id isn't a plain file name. They are also absent when the agent provider doesn't capture sessions, when the sandbox provider isn't a [bind-mount](./kinds-of-sandbox.md#bind-mount-sandbox-provider) one, and when the capture failed.

Learn: [Branch strategy](./where-commits-land.md#branch-strategy), [Session resume](./sessions-and-structured-output.md#session-resume).

## `CwdError`

```ts
interface CwdError extends Error {
  readonly _tag: "CwdError";
  readonly message: string;
  readonly cwd: string;
}

// #region check
import type { CwdError as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<CwdError, Source> = true;
// #endregion
```

The `cwd` option names a path that doesn't exist, or isn't a directory. `run()`, `createSandbox()` and `createWorktree()` reject with it before they create a worktree. `cwd` is the path as given, and `message` says which of the two it is. It is a class, so `error instanceof CwdError` matches it.

Learn: [The host](./why-sandcastle.md#the-host).

## `ForkNotSupportedError`

```ts
interface ForkNotSupportedError extends Error {
  readonly _tag: "ForkNotSupportedError";
  readonly name: "ForkNotSupportedError";
  readonly agentProvider: string;
}

// #region check
import type { ForkNotSupportedError as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<ForkNotSupportedError, Source> = true;
// #endregion
```

A session fork was asked of an agent provider whose CLI resumes a session but can't fork one: `copilot()`, `cursor()` or `vibe()`. `result.fork()` throws it before any sandbox starts. `agentProvider` is the agent provider's name, such as `"copilot"`. It is a type only, so match it on `error._tag === "ForkNotSupportedError"`, or on `name`.

Learn: [Session resume](./sessions-and-structured-output.md#session-resume).

## `NativeSandboxUnavailableError`

```ts
interface NativeSandboxUnavailableError extends Error {
  readonly _tag: "NativeSandboxUnavailableError";
  readonly message: string;
  readonly fixCommand?: string;
}

// #region check
import type { NativeSandboxUnavailableError as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<NativeSandboxUnavailableError, Source> = true;
// #endregion
```

A native sandbox provider can't run on this host: the OS is wrong, its tool isn't installed, or the kernel blocks it. `bwrap()` and `seatbelt()` check the host once per process, and throw it when called, before any worktree exists. `message` says why. `fixCommand` is a shell command that fixes the host, such as an install command, when there is one. Nothing wraps it, so `error instanceof NativeSandboxUnavailableError` matches it.

Learn: [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider).

## `NativeInteractiveNotSupportedError`

```ts
interface NativeInteractiveNotSupportedError extends Error {
  readonly _tag: "NativeInteractiveNotSupportedError";
  readonly message: string;
  readonly provider: string;
}

// #region check
import type { NativeInteractiveNotSupportedError as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<NativeInteractiveNotSupportedError, Source> = true;
// #endregion
```

`interactive()` was called with a native sandbox provider, which runs no interactive sessions. The top-level `interactive()`, and `interactive()` on a sandbox or a worktree, throw it before the agent starts. `provider` is the sandbox provider's name, such as `"bwrap"`. Nothing wraps it, so `error instanceof NativeInteractiveNotSupportedError` matches it.

Learn: [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider).

## `SyncOutPathError`

```ts
interface SyncOutPathError extends Error {
  readonly _tag: "SyncOutPathError";
  readonly message: string;
  readonly path: string;
}

// #region check
import type { SyncOutPathError as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<SyncOutPathError, Source> = true;
// #endregion
```

Sandcastle refused to bring a file back from an isolated sandbox, because its path would land outside the host worktree or inside its `.git`. The path was absolute, held a `..` segment, or led out through a symlink. `run()`, `sandbox.run()` and `wt.run()` reject with it. `path` is the path as the sandbox reported it, and `message` says why it was refused. It is a class, so `error instanceof SyncOutPathError` matches it.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers), on how an isolated sandbox syncs code in and out.
