// The sandbox handle an agent provider's session storage copies session files
// through (AgentSessionStorage in AgentProvider.ts). The 0.x bind-mount
// providers' handle, re-exported from src/SandboxProvider.ts.

/** Result of executing a command inside a sandbox. */
export interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** Handle to a running bind-mount sandbox. */
export interface BindMountSandboxHandle {
  /** Absolute path to the worktree inside the sandbox. */
  readonly worktreePath: string;
  /**
   * The id a supervisor outside this process can use to address the sandbox
   * with the runtime's own tools, e.g. `docker()` and `podman()` set it to the
   * container name (`docker rm -f <sandboxId>`). Surfaced as
   * `Sandbox.sandboxId`. Omit it when there is nothing outside the process to
   * address, as for the native `bwrap()` and `seatbelt()` sandboxes, whose
   * sandbox is a child process of this one.
   */
  readonly sandboxId?: string;
  /**
   * Absolute path to the agent's home directory, as commands running inside
   * the sandbox see it. Sandcastle runs commands there to find and place agent
   * session files. Omit when it is `/home/agent`, as in the Docker image.
   */
  readonly sandboxHomedir?: string;
  /**
   * Absolute path to a writable temp directory, as commands running inside
   * the sandbox see it. Omit when it is `/tmp`.
   */
  readonly sandboxTmpdir?: string;
  /**
   * Execute a command in the sandbox.
   *
   * Implementations MUST support line-by-line streaming via `onLine`. This is
   * how Sandcastle delivers live feedback to the user and enforces idle timeouts —
   * without a streaming implementation, neither will work. A buffered/batch
   * implementation that only calls `onLine` after the process exits does NOT
   * satisfy this contract.
   *
   * When `stdin` is set, the implementation pipes the string to the child
   * process's stdin and closes it. This avoids the Linux 128 KB per-arg limit.
   */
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
  /** Copy a single file from the host into the sandbox. */
  copyFileIn(hostPath: string, sandboxPath: string): Promise<void>;
  /** Copy a single file from the sandbox to the host. */
  copyFileOut(sandboxPath: string, hostPath: string): Promise<void>;
  /** Tear down the sandbox. */
  close(): Promise<void>;
}
