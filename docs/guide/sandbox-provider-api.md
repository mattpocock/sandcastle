# Sandbox provider API

The exports for writing your own sandbox provider, and the provider and handle types every sandbox provider is built from. [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers) teaches when to write one, with a working example of each kind.

## `SandboxProvider`

```ts
// #region imports
import type {
  BindMountSandboxProvider,
  IsolatedSandboxProvider,
  NoSandboxProvider,
} from "@ai-hero/sandcastle";
// #endregion

type SandboxProvider =
  | BindMountSandboxProvider
  | IsolatedSandboxProvider
  | NoSandboxProvider;

// #region check
import type { SandboxProvider as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<SandboxProvider, Source> = true;
// #endregion
```

Any sandbox provider: the type of the `sandbox` option on `run()`, `createSandbox()`, `wt.run()` and `wt.createSandbox()`. It is one of [`BindMountSandboxProvider`](#bindmountsandboxprovider), [`IsolatedSandboxProvider`](#isolatedsandboxprovider) or [`NoSandboxProvider`](#nosandboxprovider). The kind decides which [branch strategies](./branch-strategy-types.md#branchstrategy) a run accepts.

Learn: [Kinds of sandbox](./kinds-of-sandbox.md).

## `createBindMountSandboxProvider()`

```ts
// #region imports
import { createBindMountSandboxProvider } from "@ai-hero/sandcastle";
import type {
  BindMountSandboxProvider,
  BindMountSandboxProviderConfig,
} from "@ai-hero/sandcastle";
// #endregion

createBindMountSandboxProvider satisfies (
  config: BindMountSandboxProviderConfig,
) => BindMountSandboxProvider;
```

Creates a bind-mount sandbox provider from a [`BindMountSandboxProviderConfig`](#bindmountsandboxproviderconfig). It returns a [`BindMountSandboxProvider`](#bindmountsandboxprovider) to pass as `sandbox`. It raises no errors: `config.create` runs only when a run starts its sandbox. An omitted `env` becomes `{}`.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).

## `BindMountSandboxProviderConfig`

```ts
// #region imports
import type {
  BindMountCreateOptions,
  BindMountSandboxHandle,
} from "@ai-hero/sandcastle";
// #endregion

interface BindMountSandboxProviderConfig {
  readonly name: string;
  readonly env?: Record<string, string>;
  readonly sandboxHomedir?: string;
  readonly create: (
    options: BindMountCreateOptions,
  ) => Promise<BindMountSandboxHandle>;
}

// #region check
import type { BindMountSandboxProviderConfig as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<BindMountSandboxProviderConfig, Source> = true;
// #endregion
```

The argument to [`createBindMountSandboxProvider()`](#createbindmountsandboxprovider).

- `name`: the provider's name, shown in logs and errors.
- `env`: env vars the provider injects into the sandbox. Sandcastle merges them with the agent provider's env when the sandbox starts. A key that both set is an error ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)).
- `sandboxHomedir`: the agent's home directory inside the sandbox, such as `/home/agent`. The provider exposes it as `sandboxHomedir`. Leave it out when the sandbox has no fixed home.
- `create`: starts one sandbox for a run, from a [`BindMountCreateOptions`](#bindmountcreateoptions), and resolves to its [`BindMountSandboxHandle`](#bindmountsandboxhandle). A rejection fails the run.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).

## `BindMountCreateOptions`

```ts
interface BindMountCreateOptions {
  readonly worktreePath: string;
  readonly hostRepoPath: string;
  readonly mounts: {
    hostPath: string;
    sandboxPath: string;
    readonly?: boolean;
    optional?: boolean;
  }[];
  readonly env: Record<string, string>;
}

// #region check
import type { BindMountCreateOptions as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<BindMountCreateOptions, Source> = true;
// #endregion
```

What Sandcastle passes to a bind-mount provider's `create`.

- `worktreePath`: the host path of the directory to mount as the repo. It is the worktree, or the host repo itself under the `head` strategy.
- `hostRepoPath`: the host path of the repo root.
- `mounts`: every host path to mount, with its path inside the sandbox. They are the repo directory, the repo's git dirs, and copies of some git files in a temp directory, which Sandcastle removes after `close()`. All are already resolved to absolute paths. The provider must honour `readonly`, and mount parents before children. An `optional` mount covers a path that may be removed while the sandbox runs, such as another worktree's git files: skip it, rather than fail, when its host path is missing.
- A provider's own `mounts` option is not in `mounts`: the provider adds those mounts itself.
- `env`: the merged env vars to set inside the sandbox.

Learn: [Worktree](./where-commits-land.md#worktree), whose aside says what the git mounts protect.

## `BindMountSandboxHandle`

```ts
// #region imports
import type {
  BindMountSandboxHandle as Source,
  ExecResult,
} from "@ai-hero/sandcastle";
// #endregion

interface BindMountSandboxHandle {
  readonly worktreePath: string;
  readonly sandboxId?: string;
  readonly sandboxHomedir?: string;
  readonly sandboxTmpdir?: string;
  exec(
    command: string,
    options?: {
      onLine?: (line: string) => void;
      cwd?: string;
      sudo?: boolean;
      stdin?: string;
      signal?: AbortSignal;
    },
  ): Promise<ExecResult>;
  copyFileIn(hostPath: string, sandboxPath: string): Promise<void>;
  copyFileOut(sandboxPath: string, hostPath: string): Promise<void>;
  close(): Promise<void>;
}

// #region check
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<
  BindMountSandboxHandle,
  Pick<Source, keyof BindMountSandboxHandle>
> = true;
// #endregion
```

The running sandbox a bind-mount provider's `create` resolves to.

- `worktreePath`: the absolute path of the repo inside the sandbox.
- `sandboxId`: an id that tools outside Sandcastle can address the sandbox by, such as a container name. It surfaces as `Sandbox.sandboxId`. Leave it out when nothing outside the process can address the sandbox.
- `sandboxHomedir`: the agent's home directory, as commands inside the sandbox see it. Sandcastle places agent session files there. It defaults to `/home/agent`.
- `sandboxTmpdir`: a writable temp directory, as commands inside the sandbox see it. It defaults to `/tmp`.
- `exec`: runs a shell command in the sandbox and resolves to its [`ExecResult`](#execresult). It must call `onLine` with each stdout line as it arrives, not after the command exits: Sandcastle shows live output and enforces the idle timeout from those calls. `cwd` sets the working directory. `sudo: true` runs the command as root. `stdin` is a string to pipe to the command's stdin, which is then closed. `signal` cancels the command, as [`SandboxExecOptions`](./create-sandbox.md#sandboxexecoptions) describes: when it aborts, kill the command and every process it started, then reject with `signal.reason`. A handle that ignores `signal` makes `sandbox.exec()` wait for the command to end.
- `copyFileIn`: copies one file from the host into the sandbox.
- `copyFileOut`: copies one file from the sandbox to the host.
- `close`: tears the sandbox down.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).

## `BindMountSandboxProvider`

```ts
// #region imports
import type { BindMountSandboxProvider as Source } from "@ai-hero/sandcastle";
// #endregion

interface BindMountSandboxProvider {
  readonly name: string;
  readonly env: Record<string, string>;
  readonly sandboxHomedir: string | undefined;
}

// #region check
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<
  BindMountSandboxProvider,
  Pick<Source, keyof BindMountSandboxProvider>
> = true;
// #endregion
```

A bind-mount sandbox provider. [`createBindMountSandboxProvider()`](#createbindmountsandboxprovider) returns one, and so do `bwrap()` and `seatbelt()`. `docker()` and `podman()` build one too, but are typed [`SandboxProvider`](#sandboxprovider). Its fields repeat the config's `name`, `env` and `sandboxHomedir`. Under it, a run accepts any [`BindMountBranchStrategy`](./branch-strategy-types.md#bindmountbranchstrategy), and defaults to `head`.

Learn: [Bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider).

## `createIsolatedSandboxProvider()`

```ts
// #region imports
import { createIsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type {
  IsolatedSandboxProvider,
  IsolatedSandboxProviderConfig,
} from "@ai-hero/sandcastle";
// #endregion

createIsolatedSandboxProvider satisfies (
  config: IsolatedSandboxProviderConfig,
) => IsolatedSandboxProvider;
```

Creates an isolated sandbox provider from an [`IsolatedSandboxProviderConfig`](#isolatedsandboxproviderconfig). It returns an [`IsolatedSandboxProvider`](#isolatedsandboxprovider) to pass as `sandbox`. It raises no errors: `config.create` runs only when a run starts its sandbox. An omitted `env` becomes `{}`.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).

## `IsolatedSandboxProviderConfig`

```ts
// #region imports
import type {
  IsolatedCreateOptions,
  IsolatedSandboxHandle,
} from "@ai-hero/sandcastle";
// #endregion

interface IsolatedSandboxProviderConfig {
  readonly name: string;
  readonly env?: Record<string, string>;
  readonly create: (
    options: IsolatedCreateOptions,
  ) => Promise<IsolatedSandboxHandle>;
}

// #region check
import type { IsolatedSandboxProviderConfig as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<IsolatedSandboxProviderConfig, Source> = true;
// #endregion
```

The argument to [`createIsolatedSandboxProvider()`](#createisolatedsandboxprovider).

- `name`: the provider's name, shown in logs and errors.
- `env`: env vars the provider injects into the sandbox. Sandcastle merges them with the agent provider's env when the sandbox starts. A key that both set is an error ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)).
- `create`: starts one sandbox for a run, from an [`IsolatedCreateOptions`](#isolatedcreateoptions), and resolves to its [`IsolatedSandboxHandle`](#isolatedsandboxhandle). A rejection fails the run.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).

## `IsolatedCreateOptions`

```ts
interface IsolatedCreateOptions {
  readonly env: Record<string, string>;
}

// #region check
import type { IsolatedCreateOptions as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<IsolatedCreateOptions, Source> = true;
// #endregion
```

What Sandcastle passes to an isolated provider's `create`. `env` holds the merged env vars to set inside the sandbox. There are no mounts: Sandcastle copies the repo in through the handle.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).

## `IsolatedSandboxHandle`

```ts
// #region imports
import type {
  ExecResult,
  IsolatedSandboxHandle as Source,
} from "@ai-hero/sandcastle";
// #endregion

interface IsolatedSandboxHandle {
  readonly worktreePath: string;
  readonly sandboxId?: string;
  exec(
    command: string,
    options?: {
      onLine?: (line: string) => void;
      cwd?: string;
      sudo?: boolean;
      stdin?: string;
      signal?: AbortSignal;
    },
  ): Promise<ExecResult>;
  copyIn(hostPath: string, sandboxPath: string): Promise<void>;
  copyFileOut(sandboxPath: string, hostPath: string): Promise<void>;
  close(): Promise<void>;
}

// #region check
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<
  IsolatedSandboxHandle,
  Pick<Source, keyof IsolatedSandboxHandle>
> = true;
// #endregion
```

The running sandbox an isolated provider's `create` resolves to.

- `worktreePath`: the absolute path inside the sandbox where Sandcastle copies the repo.
- `sandboxId`: the vendor's id for the sandbox, for its own CLI or API. It surfaces as `Sandbox.sandboxId`.
- `exec`: as on [`BindMountSandboxHandle`](#bindmountsandboxhandle): it must stream each stdout line to `onLine` as it arrives.
- `copyIn`: copies a file or a directory from the host into the sandbox.
- `copyFileOut`: copies one file from the sandbox to the host. Sandcastle uses it to bring the agent's patches and new files back.
- `close`: tears the sandbox down.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).

## `IsolatedSandboxProvider`

```ts
// #region imports
import type { IsolatedSandboxProvider as Source } from "@ai-hero/sandcastle";
// #endregion

interface IsolatedSandboxProvider {
  readonly name: string;
  readonly env: Record<string, string>;
}

// #region check
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<
  IsolatedSandboxProvider,
  Pick<Source, keyof IsolatedSandboxProvider>
> = true;
// #endregion
```

An isolated sandbox provider. [`createIsolatedSandboxProvider()`](#createisolatedsandboxprovider) returns one, and so do `e2b()`, `modal()`, `sprites()`, `vercel()` and `daytona()`. Its fields repeat the config's `name` and `env`. Under it, a run accepts any [`IsolatedBranchStrategy`](./branch-strategy-types.md#isolatedbranchstrategy), and defaults to `merge-to-head`.

Learn: [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider).

## `NoSandboxProvider`

```ts
// #region imports
import type { NoSandboxProvider as Source } from "@ai-hero/sandcastle";
// #endregion

interface NoSandboxProvider {
  readonly name: string;
  readonly env: Record<string, string>;
}

// #region check
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<
  NoSandboxProvider,
  Pick<Source, keyof NoSandboxProvider>
> = true;
// #endregion
```

The no-sandbox provider that `noSandbox()` returns: the agent runs on the host. `name` is the provider's name, and `env` the env vars it passes to the agent. Under it, a run accepts any [`NoSandboxBranchStrategy`](./branch-strategy-types.md#nosandboxbranchstrategy), and defaults to `head`. There is no factory for your own.

Learn: [No-sandbox provider](./kinds-of-sandbox.md#no-sandbox-provider).

## `NoSandboxHandle`

```ts
// #region imports
import type {
  ExecResult,
  NoSandboxHandle as Source,
} from "@ai-hero/sandcastle";
// #endregion

interface NoSandboxHandle {
  readonly worktreePath: string;
  exec(
    command: string,
    options?: {
      onLine?: (line: string) => void;
      cwd?: string;
      sudo?: boolean;
      stdin?: string;
      signal?: AbortSignal;
    },
  ): Promise<ExecResult>;
  close(): Promise<void>;
}

// #region check
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<
  NoSandboxHandle,
  Pick<Source, keyof NoSandboxHandle>
> = true;
// #endregion
```

The handle of a [`NoSandboxProvider`](#nosandboxprovider). `worktreePath` is the repo's path on the host. `exec` runs a command on the host, as on [`BindMountSandboxHandle`](#bindmountsandboxhandle). `close` does nothing, since there is no sandbox to tear down.

Learn: [No-sandbox provider](./kinds-of-sandbox.md#no-sandbox-provider).

## `ExecResult`

```ts
interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

// #region check
import type { ExecResult as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<ExecResult, Source> = true;
// #endregion
```

What a handle's `exec` resolves to, and what `sandbox.exec()` returns: the command's whole stdout and stderr, and its exit code. `0` means success. A custom provider must report a non-zero exit code for a command killed by a signal. `docker()` and `podman()` report `1`.

Learn: [Custom sandbox providers](./kinds-of-sandbox.md#custom-sandbox-providers).
