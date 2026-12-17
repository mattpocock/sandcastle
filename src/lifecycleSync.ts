/**
 * The sandbox lifecycle's sync of the agent's commits to the host, after its
 * work succeeds, and after the agent fails.
 */
import { Effect } from "effect";
import { Display } from "./Display.js";
import { AgentError } from "./errors.js";
import type { SandboxError, SyncError, SyncOutPathError } from "./errors.js";
import { readCommitsOrUndefined } from "./lifecycleHostGit.js";
import type { SandboxService } from "./SandboxFactory.js";
// Renamed on import: the count runs git in the sandbox asynchronously, and
// node(no-sync) reads a trailing "Sync" as a blocking fs call.
import { countCommitsToSync as countCommitsToBringBack } from "./syncOut.js";

/** The parts of a lifecycle run that syncing and collecting commits read. */
interface SyncRun {
  readonly sandbox: SandboxService;
  readonly options: {
    readonly hostRepoDir: string;
    readonly sandboxRepoDir: string;
    readonly applyToHost?: () => Effect.Effect<
      void,
      SyncError | SyncOutPathError
    >;
  };
  readonly commitCollectionTimeoutMs: number;
}

/**
 * Syncs changes from sandbox to host worktree (isolated sandbox only).
 * The count resolves the base from the same sandbox-owned ref `syncOut`
 * uses, so on run 2+ we don't anchor to the host's `am`-rewritten HEAD
 * (which the sandbox has never seen) and silently degrade to 0.
 */
export const syncToHost = (
  run: SyncRun,
  baseHead: string,
): Effect.Effect<void, SandboxError, Display> =>
  Effect.gen(function* () {
    const { applyToHost, sandboxRepoDir } = run.options;
    if (!applyToHost) {
      return;
    }
    const display = yield* Display;
    const commitCount = yield* countCommitsToBringBack(
      run.sandbox,
      sandboxRepoDir,
      baseHead,
    );

    yield* display.taskLog(
      commitCount > 0
        ? `Syncing ${commitCount} commit${commitCount === 1 ? "" : "s"} to host`
        : "No commits to sync out",
      () => applyToHost(),
    );
  });

/** `error` with `commits` attached, keeping its other fields. */
export const withCommits = (
  error: AgentError,
  commits: { sha: string }[],
): AgentError =>
  new AgentError({
    message: error.message,
    ...(error.preservedWorktreePath === undefined
      ? {}
      : { preservedWorktreePath: error.preservedWorktreePath }),
    ...(error.sessionId === undefined ? {} : { sessionId: error.sessionId }),
    ...(error.sessionFilePath === undefined
      ? {}
      : { sessionFilePath: error.sessionFilePath }),
    commits,
  });

/**
 * `error`, with the commits the agent made before it failed when it is an
 * AgentError: an agent can commit and then have its stream report an error.
 * Never fails, so a failure while collecting can't replace `error`; when the
 * commits can't be synced to the host or read there, `error` goes out as is.
 */
const attachCommits = (
  run: SyncRun,
  error: SandboxError,
  target: { readonly baseHead: string; readonly targetBranch: string },
): Effect.Effect<SandboxError, never, Display> =>
  Effect.gen(function* () {
    if (!(error instanceof AgentError)) {
      return error;
    }
    // Isolated providers: the commits are only in the sandbox until synced,
    // and an unsynced host branch would wrongly show none.
    const synced = yield* syncToHost(run, target.baseHead).pipe(
      Effect.as(true),
      Effect.catchAllCause(() => Effect.succeed(false)),
    );
    if (!synced) {
      return error;
    }
    // The target branch's ref, not HEAD: in merge-to-head the host's HEAD is
    // its own branch, and the agent's commits are on the temp branch.
    const commits = yield* readCommitsOrUndefined(
      `${target.baseHead}..refs/heads/${target.targetBranch}`,
      run.options.hostRepoDir,
      run.commitCollectionTimeoutMs,
    );
    return commits === undefined ? error : withCommits(error, commits);
  });

/**
 * When the work fails with an AgentError, attaches the agent's commits to it.
 * The failure still skips the merge, so the host's checked-out branch is left
 * as it was.
 */
export const keepCommitsOnFailure =
  (
    run: SyncRun,
    target: { readonly baseHead: string; readonly targetBranch: string },
  ) =>
  <A>(
    work: Effect.Effect<A, SandboxError, Display>,
  ): Effect.Effect<A, SandboxError, Display> =>
    work.pipe(
      Effect.catchAll((error) =>
        Effect.flip(attachCommits(run, error, target)),
      ),
    );
