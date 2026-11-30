# Errors

The error types Sandcastle exports, so your code can tell one failure from another. [`StructuredOutputError`](./structured-output-api.md#structuredoutputerror) sits with the structured output API.

`run()`, `createSandbox()` and `createWorktree()` reject with a wrapper around a [`CwdError`](#cwderror), not with the error itself. `run()`, `sandbox.run()` and `wt.run()` do the same with a [`SyncOutPathError`](#syncoutpatherror). The wrapper is an `Error` whose `name` is the error's own with `(FiberFailure) ` in front, such as `(FiberFailure) CwdError`, and whose `message` is the error's own. Match these two on `name` or `message`, not with `instanceof`.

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

The `cwd` option names a path that doesn't exist, or isn't a directory. `run()`, `createSandbox()` and `createWorktree()` raise it, wrapped as above, before they create a worktree. `cwd` is the path as given, and `message` says which of the two it is.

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

A session fork was asked of an agent provider whose CLI resumes a session but can't fork one: `copilot()` or `cursor()`. `result.fork()` throws it before any sandbox starts. `agentProvider` is the agent provider's name, such as `"copilot"`. It is a type only, so match it on `error._tag === "ForkNotSupportedError"`, or on `name`.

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

Sandcastle refused to bring a file back from an isolated sandbox, because its path would land outside the host worktree or inside its `.git`. The path was absolute, held a `..` segment, or led out through a symlink. The run fails, wrapped as above. `path` is the path as the sandbox reported it, and `message` says why it was refused.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers), on how an isolated sandbox syncs code in and out.
