import { Data } from "effect";
import type { CwdError } from "./resolveCwd.js";
import type { RunResult } from "./run.js";

/** Command execution failed in the sandbox */
export class ExecError extends Data.TaggedError("ExecError")<{
  readonly message: string;
  readonly command: string;
  /** Exit code of the failed command, when the command ran but returned non-zero.
   *  Absent when the failure was the exec itself (e.g. the SDK threw before a code was available). */
  readonly exitCode?: number;
}> {}

/** Command execution failed on the host */
export class ExecHostError extends Data.TaggedError("ExecHostError")<{
  readonly message: string;
  readonly command: string;
}> {}

/** File copy between host and sandbox failed */
export class CopyError extends Data.TaggedError("CopyError")<{
  readonly message: string;
}> {}

/** Setting up a `bwrap()` sandbox's private dirs failed */
export class BwrapError extends Data.TaggedError("BwrapError")<{
  readonly message: string;
}> {}

/** Setting up a `seatbelt()` sandbox's private dirs failed */
export class SeatbeltError extends Data.TaggedError("SeatbeltError")<{
  readonly message: string;
}> {}

/** Docker infrastructure operation failed */
export class DockerError extends Data.TaggedError("DockerError")<{
  readonly message: string;
}> {}

/** Podman infrastructure operation failed */
export class PodmanError extends Data.TaggedError("PodmanError")<{
  readonly message: string;
}> {}

/** A container image to act on does not exist */
export class ImageNotFoundError extends Data.TaggedError("ImageNotFoundError")<{
  readonly message: string;
}> {}

/** Git sync-in or sync-out operation failed */
export class SyncError extends Data.TaggedError("SyncError")<{
  readonly message: string;
}> {}

/**
 * Sync-out refused to write a file on the host because its path, as reported
 * by the sandbox, would land outside the host worktree (or in its `.git`).
 */
export class SyncOutPathError extends Data.TaggedError("SyncOutPathError")<{
  readonly message: string;
  /** The offending path, as the sandbox reported it. */
  readonly path: string;
}> {}

/**
 * `interactive()` was called with a native sandbox provider, which doesn't
 * run interactive sessions.
 */
export class NativeInteractiveNotSupportedError extends Data.TaggedError(
  "NativeInteractiveNotSupportedError",
)<{
  readonly message: string;
  /** The native sandbox provider's name. */
  readonly provider: string;
}> {}

/**
 * A native sandbox provider's OS mechanism isn't usable on this host (wrong
 * OS, tool not installed, or blocked by the kernel). Thrown when the provider
 * is constructed, so it never runs unsandboxed.
 */
export class NativeSandboxUnavailableError extends Data.TaggedError(
  "NativeSandboxUnavailableError",
)<{
  readonly message: string;
  /** A shell command that fixes the host, when there is one. */
  readonly fixCommand?: string;
}> {}

/**
 * A host-side git command failed, or was refused because the repository's
 * `.git` did not lead where it should.
 */
export class HostGitError extends Data.TaggedError("HostGitError")<{
  readonly message: string;
  readonly args: readonly string[];
  readonly stdout: string;
  readonly stderr: string;
}> {}

/** Git worktree operation failed */
export class WorktreeError extends Data.TaggedError("WorktreeError")<{
  readonly message: string;
}> {}

/** Prompt resolution or preprocessing failed */
export class PromptError extends Data.TaggedError("PromptError")<{
  readonly message: string;
  /** Exit code of the failing shell expression, set when the failure is a non-zero
   *  exit from a `` !`command` `` expansion. Absent for other prompt-resolution failures
   *  (missing template arg, file not readable, etc.). Mirrors the optional `exitCode` on `ExecError`. */
  readonly exitCode?: number;
}> {}

/** Agent invocation failed */
export class AgentError extends Data.TaggedError("AgentError")<{
  readonly message: string;
  /** Host path to the preserved worktree, set when the worktree was kept after failure. */
  readonly preservedWorktreePath?: string;
  /** The commits the run made before the agent failed, as `RunResult.commits` lists them; absent when Sandcastle couldn't read them. */
  readonly commits?: RunResult["commits"];
  /** The id of the failed iteration's agent session, set when Sandcastle captured it to the host. */
  readonly sessionId?: string;
  /** The host path of that captured session file, set with `sessionId`. */
  readonly sessionFilePath?: string;
}> {}

/** .sandcastle/ config directory missing, or its .env not a plain file */
export class ConfigDirError extends Data.TaggedError("ConfigDirError")<{
  readonly message: string;
}> {}

/** Initialization or setup operation failed */
export class InitError extends Data.TaggedError("InitError")<{
  readonly message: string;
}> {}

/** Run exceeded the configured agent idle timeout */
export class AgentIdleTimeoutError extends Data.TaggedError(
  "AgentIdleTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
  /** Host path to the preserved worktree, set when the worktree was kept after failure. */
  readonly preservedWorktreePath?: string;
  /** The id of the idle agent's session, set when Sandcastle captured it to the host. */
  readonly sessionId?: string;
  /** The host path of that captured session file, set with `sessionId`. */
  readonly sessionFilePath?: string;
}> {}

/** Git worktree create or prune timed out */
export class WorktreeTimeoutError extends Data.TaggedError(
  "WorktreeTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
  readonly path: string;
  readonly operation: "create" | "prune";
}> {}

/** Sandbox container start timed out */
export class ContainerStartTimeoutError extends Data.TaggedError(
  "ContainerStartTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
}> {}

/** Copying files to worktree timed out */
export class CopyToWorktreeTimeoutError extends Data.TaggedError(
  "CopyToWorktreeTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
  readonly paths: string[];
}> {}

/** Fallback cp -R to worktree failed */
export class CopyToWorktreeError extends Data.TaggedError(
  "CopyToWorktreeError",
)<{
  readonly message: string;
  readonly path: string;
  readonly stderr: string;
  readonly exitCode: number | null;
}> {}

/** Git sync-in for isolated providers timed out */
export class SyncInTimeoutError extends Data.TaggedError("SyncInTimeoutError")<{
  readonly message: string;
  readonly timeoutMs: number;
}> {}

/** onSandboxReady hook command timed out */
export class HookTimeoutError extends Data.TaggedError("HookTimeoutError")<{
  readonly message: string;
  readonly timeoutMs: number;
  readonly command: string;
}> {}

/** Git config setup command timed out */
export class GitSetupTimeoutError extends Data.TaggedError(
  "GitSetupTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
  readonly command: string;
}> {}

/** Prompt shell expression expansion timed out */
export class PromptExpansionTimeoutError extends Data.TaggedError(
  "PromptExpansionTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
  readonly expression: string;
  /** Wall-clock time the shell expression actually ran before timing out, measured at the throw site.
   *  Distinct from `timeoutMs` (the configured deadline) so a downstream orchestrator can tell a
   *  genuine contention timeout from a near-instant abort. */
  readonly elapsedMs: number;
}> {}

/** Commit collection timed out */
export class CommitCollectionTimeoutError extends Data.TaggedError(
  "CommitCollectionTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
}> {}

/** Merge-to-host branch timed out */
export class MergeToHostTimeoutError extends Data.TaggedError(
  "MergeToHostTimeoutError",
)<{
  readonly message: string;
  readonly timeoutMs: number;
  readonly sourceBranch: string;
  readonly targetBranch: string;
}> {}

export { withTimeout } from "./withTimeout.js";

/**
 * `.fork()` was called on an agent provider whose CLI resumes a session but
 * has no native fork. Thrown before any sandbox starts.
 */
export class ForkNotSupportedError extends Data.TaggedError(
  "ForkNotSupportedError",
)<{
  readonly message: string;
  readonly agentProvider: string;
}> {}

/** Session capture (read, rewrite, or write) failed */
export class SessionCaptureError extends Data.TaggedError(
  "SessionCaptureError",
)<{
  readonly message: string;
  readonly sessionId: string;
}> {}

/** The provided `cwd` path does not exist or is not a directory. */
export { CwdError } from "./resolveCwd.js";

/** Union of all sandbox-related errors */
export type SandboxError =
  | CwdError
  | ExecError
  | ExecHostError
  | CopyError
  | DockerError
  | PodmanError
  | ImageNotFoundError
  | SyncError
  | SyncOutPathError
  | WorktreeError
  | PromptError
  | AgentError
  | ConfigDirError
  | InitError
  | AgentIdleTimeoutError
  | WorktreeTimeoutError
  | ContainerStartTimeoutError
  | CopyToWorktreeTimeoutError
  | CopyToWorktreeError
  | SyncInTimeoutError
  | HookTimeoutError
  | GitSetupTimeoutError
  | PromptExpansionTimeoutError
  | CommitCollectionTimeoutError
  | MergeToHostTimeoutError
  | SessionCaptureError;
