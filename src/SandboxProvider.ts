/**
 * Sandbox provider types — the pluggable interface for sandbox runtimes.
 *
 * Provider authors implement a small Promise-based interface. Sandcastle
 * handles worktree creation, git mount resolution, and commit extraction.
 */

export type {
  BindMountBranchStrategy,
  BranchStrategy,
  HeadBranchStrategy,
  IsolatedBranchStrategy,
  MergeToHeadBranchStrategy,
  NamedBranchStrategy,
  NoSandboxBranchStrategy,
} from "./BranchStrategy.js";
export {
  createBindMountSandboxProvider,
  createIsolatedSandboxProvider,
} from "./createSandboxProvider.js";

/**
 * The stdout, stderr and exit code of a command run in a sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#execresult}
 */
export interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** The streams a handle's `interactiveExec` wires to the process it spawns. */
export interface InteractiveExecOptions {
  readonly stdin: NodeJS.ReadableStream;
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
  readonly cwd?: string;
}

/**
 * The running sandbox a bind-mount sandbox provider's `create` resolves to.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#bindmountsandboxhandle}
 */
export interface BindMountSandboxHandle {
  /** Absolute path to the worktree inside the sandbox. */
  readonly worktreePath: string;
  /** An id that tools outside Sandcastle can address the sandbox by, such as a container name. */
  readonly sandboxId?: string;
  /** The agent's home directory as commands inside the sandbox see it, `/home/agent` by default. */
  readonly sandboxHomedir?: string;
  /** A writable temp directory as commands inside the sandbox see it, `/tmp` by default. */
  readonly sandboxTmpdir?: string;
  /** Runs a command in the sandbox, calling `onLine` with each stdout line as it arrives. */
  exec(
    command: string,
    options?: {
      onLine?: (line: string) => void;
      cwd?: string;
      sudo?: boolean;
      stdin?: string;
      /** Cancels the command: aborting kills it and everything it started, and rejects with the signal's reason. */
      signal?: AbortSignal;
    },
  ): Promise<ExecResult>;
  /** Launches an interactive process inside the sandbox, with a pseudo-terminal when stdin is a TTY. */
  interactiveExec?(
    args: string[],
    options: InteractiveExecOptions,
  ): Promise<{ exitCode: number }>;
  /** Copy a single file from the host into the sandbox. */
  copyFileIn(hostPath: string, sandboxPath: string): Promise<void>;
  /** Copy a single file from the sandbox to the host. */
  copyFileOut(sandboxPath: string, hostPath: string): Promise<void>;
  /** Tear down the sandbox. */
  close(): Promise<void>;
}

/**
 * What Sandcastle passes to a bind-mount sandbox provider's `create`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#bindmountcreateoptions}
 */
export interface BindMountCreateOptions {
  /** Host-side path to the worktree directory. */
  readonly worktreePath: string;
  /** Host-side path to the original repo root. */
  readonly hostRepoPath: string;
  /** The host paths to mount, each with its path in the sandbox. */
  readonly mounts: {
    hostPath: string;
    sandboxPath: string;
    readonly?: boolean;
    optional?: boolean;
  }[];
  /** Environment variables to inject into the sandbox. */
  readonly env: Record<string, string>;
}

/**
 * The configuration `createBindMountSandboxProvider()` takes.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#bindmountsandboxproviderconfig}
 */
export interface BindMountSandboxProviderConfig {
  /** Human-readable name for this provider (e.g. "docker", "podman"). */
  readonly name: string;
  /** Environment variables injected by this provider. Merged at launch time. */
  readonly env?: Record<string, string>;
  /** The agent's home directory inside the sandbox, such as `/home/agent`. */
  readonly sandboxHomedir?: string;
  /** Create a sandbox handle from the given options. */
  readonly create: (
    options: BindMountCreateOptions,
  ) => Promise<BindMountSandboxHandle>;
}

/**
 * The running sandbox an isolated sandbox provider's `create` resolves to.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#isolatedsandboxhandle}
 */
export interface IsolatedSandboxHandle {
  /** Absolute path to the worktree inside the sandbox. */
  readonly worktreePath: string;
  /** The vendor's id for the sandbox, for its own CLI or API. */
  readonly sandboxId?: string;
  /** Runs a command in the sandbox, calling `onLine` with each stdout line as it arrives. */
  exec(
    command: string,
    options?: {
      onLine?: (line: string) => void;
      cwd?: string;
      sudo?: boolean;
      stdin?: string;
      /** Cancels the command: aborting kills it and everything it started, and rejects with the signal's reason. */
      signal?: AbortSignal;
    },
  ): Promise<ExecResult>;
  /** Launches an interactive process inside the sandbox, with a pseudo-terminal when stdin is a TTY. */
  interactiveExec?(
    args: string[],
    options: InteractiveExecOptions,
  ): Promise<{ exitCode: number }>;
  /** Copy a file or directory from the host into the sandbox. */
  copyIn(hostPath: string, sandboxPath: string): Promise<void>;
  /** Copy a single file from the sandbox to the host. */
  copyFileOut(sandboxPath: string, hostPath: string): Promise<void>;
  /** Tear down the sandbox. */
  close(): Promise<void>;
}

/**
 * What Sandcastle passes to an isolated sandbox provider's `create`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#isolatedcreateoptions}
 */
export interface IsolatedCreateOptions {
  /** Environment variables to inject into the sandbox. */
  readonly env: Record<string, string>;
}

/**
 * The configuration `createIsolatedSandboxProvider()` takes.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#isolatedsandboxproviderconfig}
 */
export interface IsolatedSandboxProviderConfig {
  /** Human-readable name for this provider (e.g. "daytona", "e2b"). */
  readonly name: string;
  /** Environment variables injected by this provider. Merged at launch time. */
  readonly env?: Record<string, string>;
  /** Create an isolated sandbox handle from the given options. */
  readonly create: (
    options: IsolatedCreateOptions,
  ) => Promise<IsolatedSandboxHandle>;
}

/**
 * A sandbox provider that mounts the worktree into the sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#bindmountsandboxprovider}
 */
export interface BindMountSandboxProvider {
  /** @internal Discriminator for internal dispatch. */
  readonly tag: "bind-mount";
  /** Human-readable provider name. */
  readonly name: string;
  /** Environment variables injected by this provider. */
  readonly env: Record<string, string>;
  /** The agent's home directory inside the sandbox, if the provider declares one. */
  readonly sandboxHomedir: string | undefined;
  /** @internal Create a sandbox handle. */
  readonly create: (
    options: BindMountCreateOptions,
  ) => Promise<BindMountSandboxHandle>;
}

/**
 * A sandbox provider that copies the repo into the sandbox and syncs commits back.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#isolatedsandboxprovider}
 */
export interface IsolatedSandboxProvider {
  /** @internal Discriminator for internal dispatch. */
  readonly tag: "isolated";
  /** Human-readable provider name. */
  readonly name: string;
  /** Environment variables injected by this provider. */
  readonly env: Record<string, string>;
  /** @internal Create an isolated sandbox handle. */
  readonly create: (
    options: IsolatedCreateOptions,
  ) => Promise<IsolatedSandboxHandle>;
}

/**
 * The handle of the no-sandbox provider, which runs commands on the host.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#nosandboxhandle}
 */
export interface NoSandboxHandle {
  /** Absolute path to the worktree on the host. */
  readonly worktreePath: string;
  /** Runs a command on the host, calling `onLine` with each stdout line as it arrives. */
  exec(
    command: string,
    options?: {
      onLine?: (line: string) => void;
      cwd?: string;
      sudo?: boolean;
      stdin?: string;
      /** Cancels the command: aborting kills it and everything it started, and rejects with the signal's reason. */
      signal?: AbortSignal;
    },
  ): Promise<ExecResult>;
  /** Launches an interactive process on the host with inherited stdio. */
  interactiveExec(
    args: string[],
    options: InteractiveExecOptions,
  ): Promise<{ exitCode: number }>;
  /** No-op — no container to tear down. */
  close(): Promise<void>;
}

/**
 * The sandbox provider that runs the agent on the host, with no sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#nosandboxprovider}
 */
export interface NoSandboxProvider {
  /** @internal Discriminator for internal dispatch. */
  readonly tag: "none";
  /** Human-readable provider name. */
  readonly name: string;
  /** Environment variables injected by this provider. */
  readonly env: Record<string, string>;
  /** @internal Create a no-sandbox handle. */
  readonly create: (options: {
    readonly worktreePath: string;
    readonly env: Record<string, string>;
  }) => Promise<NoSandboxHandle>;
}

/**
 * Any sandbox provider: bind-mount, isolated or no-sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandbox-provider-api#sandboxprovider}
 */
export type SandboxProvider =
  | BindMountSandboxProvider
  | IsolatedSandboxProvider
  | NoSandboxProvider;

/** @deprecated Use `SandboxProvider` — it now includes `NoSandboxProvider`. */
export type AnySandboxProvider = SandboxProvider;
