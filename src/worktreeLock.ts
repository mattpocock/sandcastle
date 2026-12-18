/**
 * The lock that gives a branch's worktree to one run at a time (ADR 0007).
 *
 * Opening a branch's worktree takes `.sandcastle/locks/<name>.lock`, where
 * `<name>` is the worktree's folder under `.sandcastle/worktrees/`. The file
 * holds the owner's pid, the branch and when it was taken. It lives outside
 * the worktree, so the agent never sees it.
 *
 * - A lock whose owner is alive fails the open fast: "Worktree is in use by
 *   process <PID>". There is no waiting: two runs on one branch is a caller
 *   error.
 * - A lock whose owner has died is removed, and the open goes ahead.
 * - The lock is released when the run is done with the worktree, whether it
 *   removes the worktree or keeps it. A process that exits first leaves its
 *   lock behind, and the next opener clears it.
 *
 * The lock file is written whole, then hard-linked into place, so it appears
 * atomically and is never seen half-written. Only the branch strategy takes
 * a lock: merge-to-head branches are unique per run.
 */

import { dirname, join, resolve } from "node:path";
import { FileSystem } from "@effect/platform";
import type { PlatformError } from "@effect/platform/Error";
import { DateTime, Effect, Option, Schema } from "effect";
import { WorktreeError } from "./errors.js";
import {
  LockData,
  isProcessAlive,
  readLock,
  removeIfUnchanged,
  tempFilePid,
  tryCreate,
} from "./worktreeLockFile.js";

/** A lock this process holds, and how to give it back. */
export interface HeldLock {
  readonly lockPath: string;
  /** Deletes the lock file, unless something else replaced it. Never fails. */
  readonly release: Effect.Effect<void>;
}

/** The text of each lock this process holds, by lock file path. */
const heldByPath = new Map<string, string>();
/** The lock each worktree handed out by this process holds, by worktree path. */
const heldByWorktree = new Map<string, HeldLock>();

/**
 * The live owner of a lock file's text, or none when the lock is stale:
 * unreadable, or its owner is dead. A lock with this process's pid that this
 * process does not hold is stale too: an earlier process with the same pid
 * left it (pids start again in each container).
 */
const liveOwner = (lockPath: string, raw: string): Option.Option<LockData> =>
  Schema.decodeUnknownOption(LockData)(raw).pipe(
    Option.filter((data) =>
      data.pid === process.pid
        ? heldByPath.get(lockPath) === raw
        : isProcessAlive(data.pid),
    ),
  );

const inUseError = (
  owner: LockData,
  worktreePath: string,
  lockPath: string,
): WorktreeError => {
  const since = owner.acquiredAt === "" ? "" : `, since ${owner.acquiredAt}`;
  const detail =
    owner.branch === "" ? "" : ` (branch '${owner.branch}'${since})`;
  return new WorktreeError({
    message:
      `Worktree is in use by process ${String(owner.pid)}${detail}. ` +
      `Another run has the worktree at ${worktreePath} open, and two runs on one branch would share it. ` +
      `Wait for that run to finish, or use a different branch. ` +
      `If no such run exists, delete ${lockPath}.`,
  });
};

/** Takes the lock as `content`, given that it is free; holds it from now on. */
const hold = (
  fs: FileSystem.FileSystem,
  lockPath: string,
  content: string,
): HeldLock => {
  heldByPath.set(lockPath, content);
  return {
    lockPath,
    release: Effect.suspend(() => {
      if (heldByPath.get(lockPath) !== content) {
        return Effect.void;
      }
      heldByPath.delete(lockPath);
      return removeIfUnchanged(fs, lockPath, content).pipe(Effect.ignore);
    }),
  };
};

/**
 * One attempt at the lock: takes it, fails when a live process holds it, or
 * clears a stale lock and succeeds with none, for another attempt.
 */
const attempt = (
  fs: FileSystem.FileSystem,
  target: {
    readonly lockPath: string;
    readonly content: string;
    readonly worktreePath: string;
  },
): Effect.Effect<Option.Option<HeldLock>, PlatformError | WorktreeError> => {
  const { lockPath, content, worktreePath } = target;
  const contend = (
    raw: string,
  ): Effect.Effect<Option.Option<HeldLock>, PlatformError | WorktreeError> =>
    Option.match(liveOwner(lockPath, raw), {
      onSome: (owner) => Effect.fail(inUseError(owner, worktreePath, lockPath)),
      onNone: () =>
        removeIfUnchanged(fs, lockPath, raw).pipe(
          Effect.as(Option.none<HeldLock>()),
        ),
    });
  return tryCreate(fs, lockPath, content).pipe(
    Effect.flatMap((created) =>
      created
        ? Effect.succeed(Option.some(hold(fs, lockPath, content)))
        : readLock(fs, lockPath).pipe(
            Effect.flatMap(
              Option.match({
                // Released in between: try again.
                onNone: () => Effect.succeed(Option.none<HeldLock>()),
                onSome: contend,
              }),
            ),
          ),
    ),
  );
};

/**
 * Takes the lock for the worktree at `worktreePath`, failing with
 * "Worktree is in use by process <PID>" when a live process holds it. A
 * stale lock is removed and the lock taken. Three attempts cover losing a
 * race to clear a stale lock.
 */
export const acquireWorktreeLock = (target: {
  readonly lockPath: string;
  readonly branch: string;
  readonly worktreePath: string;
}): Effect.Effect<HeldLock, WorktreeError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { lockPath, branch, worktreePath } = target;
    yield* fs.makeDirectory(dirname(lockPath), { recursive: true });
    const now = yield* DateTime.now;
    const json = yield* Schema.encode(LockData)({
      pid: process.pid,
      branch,
      acquiredAt: DateTime.formatIso(now),
    }).pipe(
      Effect.mapError(
        (e) => new WorktreeError({ message: `Bad lock: ${e.message}` }),
      ),
    );
    const content = `${json}\n`;
    const once = attempt(fs, { lockPath, content, worktreePath });
    for (const _ of [1, 2, 3]) {
      const held = yield* once;
      if (Option.isSome(held)) {
        return held.value;
      }
    }
    return yield* new WorktreeError({
      message: `Could not take the worktree lock at ${lockPath}: other runs kept taking it. Try again.`,
    });
  }).pipe(
    Effect.catchTags({
      SystemError: (e) => Effect.fail(lockFailure(target.lockPath, e)),
      BadArgument: (e) => Effect.fail(lockFailure(target.lockPath, e)),
    }),
  );

const lockFailure = (lockPath: string, e: PlatformError): WorktreeError =>
  new WorktreeError({
    message: `Could not take the worktree lock at ${lockPath}: ${e.message}`,
  });

const worktreeKey = (worktreePath: string): string => resolve(worktreePath);

/** Records that the worktree handed out at `worktreePath` holds `lock`. */
export const recordWorktreeLock = (
  worktreePath: string,
  lock: HeldLock,
): void => {
  heldByWorktree.set(worktreeKey(worktreePath), lock);
};

/**
 * Releases the lock the worktree at `worktreePath` holds, if this process
 * handed it out with one. Never fails; a no-op for a worktree with no lock.
 */
export const releaseWorktreeLock = (
  worktreePath: string,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    const key = worktreeKey(worktreePath);
    const lock = heldByWorktree.get(key);
    if (lock === undefined) {
      return Effect.void;
    }
    heldByWorktree.delete(key);
    return lock.release;
  });

/** Removes one entry of the locks dir when it is stale (see pruneStaleLocks). */
const pruneEntry = (
  fs: FileSystem.FileSystem,
  entryPath: string,
): Effect.Effect<void, PlatformError> => {
  if (entryPath.endsWith(".lock")) {
    return readLock(fs, entryPath).pipe(
      Effect.flatMap((raw) =>
        Option.isSome(raw) && Option.isNone(liveOwner(entryPath, raw.value))
          ? removeIfUnchanged(fs, entryPath, raw.value)
          : Effect.void,
      ),
    );
  }
  const pid = tempFilePid(entryPath);
  return pid !== undefined && pid !== process.pid && !isProcessAlive(pid)
    ? fs.remove(entryPath)
    : Effect.void;
};

/**
 * Removes the stale locks in `repoDir`'s `.sandcastle/locks/`: those whose
 * owner has died, or that can't be read, and temp files a dead opener left.
 * A lock with a live owner is kept even when its worktree folder is missing:
 * its owner may be creating the worktree right now, and releases it itself.
 * Never fails: what can't be pruned now is pruned next time.
 */
export const pruneStaleLocks = (
  repoDir: string,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const locksDir = join(repoDir, ".sandcastle", "locks");
    const entries = yield* fs
      .readDirectory(locksDir)
      .pipe(Effect.orElseSucceed((): string[] => []));
    yield* Effect.forEach(
      entries,
      (entry) => pruneEntry(fs, join(locksDir, entry)).pipe(Effect.ignore),
      { discard: true },
    );
  });
