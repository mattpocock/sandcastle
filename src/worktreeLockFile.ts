/**
 * The lock files behind `worktreeLock.ts`: what one says, reading it,
 * creating it atomically, deleting a stale one, and telling whether the
 * process that wrote it is alive.
 */

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { FileSystem } from "@effect/platform";
import type { PlatformError } from "@effect/platform/Error";
import { Effect, Option, Schema } from "effect";

/** What a lock file says. */
export const LockData = Schema.parseJson(
  Schema.Struct({
    pid: Schema.Number,
    branch: Schema.optionalWith(Schema.String, { default: () => "" }),
    acquiredAt: Schema.optionalWith(Schema.String, { default: () => "" }),
  }),
);
export type LockData = typeof LockData.Type;

export const isReason =
  (reason: string) =>
  (e: PlatformError): boolean =>
    e._tag === "SystemError" && e.reason === reason;

/** The lock file for the worktree folder `name`, in `repoDir`'s `.sandcastle/locks/`. */
export const lockPathFor = (repoDir: string, name: string): string =>
  join(repoDir, ".sandcastle", "locks", `${name}.lock`);

/**
 * Whether process `pid` is alive. `process.kill(pid, 0)` sends no signal; it
 * fails with ESRCH when there is no such process, on Windows too (libuv opens
 * the process and checks it has not exited). Any other failure (EPERM: the
 * process exists but belongs to someone else) counts as alive, so a lock is
 * never taken from a live owner.
 */
export const isProcessAlive = (pid: number): boolean => {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ESRCH"
    );
  }
};

/** A lock file's text, or none when there is no lock file. */
export const readLock = (
  fs: FileSystem.FileSystem,
  lockPath: string,
): Effect.Effect<Option.Option<string>, PlatformError> =>
  fs.readFileString(lockPath).pipe(
    Effect.map(Option.some),
    Effect.catchIf(isReason("NotFound"), () => Effect.succeedNone),
  );

/**
 * Deletes a stale lock, unless it changed since it was read as `staleRaw`:
 * another opener may have cleared it and taken the lock in between.
 */
export const removeIfUnchanged = (
  fs: FileSystem.FileSystem,
  lockPath: string,
  staleRaw: string,
): Effect.Effect<void, PlatformError> =>
  readLock(fs, lockPath).pipe(
    Effect.flatMap((raw) =>
      Option.contains(raw, staleRaw)
        ? fs
            .remove(lockPath)
            .pipe(Effect.catchIf(isReason("NotFound"), () => Effect.void))
        : Effect.void,
    ),
  );

/**
 * Creates the lock file holding `content`, or succeeds with false when one
 * already exists. The text goes into a temp file first, which is hard-linked
 * into place: the link fails if the lock exists, so two openers can never
 * both succeed. A file system with no hard links gets an exclusive create.
 */
export const tryCreate = (
  fs: FileSystem.FileSystem,
  lockPath: string,
  content: string,
): Effect.Effect<boolean, PlatformError> => {
  const tmp = `${lockPath}.${String(process.pid)}.${randomBytes(4).toString("hex")}.tmp`;
  const exclusive = fs.writeFileString(lockPath, content, { flag: "wx" }).pipe(
    Effect.as(true),
    Effect.catchIf(isReason("AlreadyExists"), () => Effect.succeed(false)),
  );
  return fs.writeFileString(tmp, content, { flag: "wx" }).pipe(
    Effect.andThen(fs.link(tmp, lockPath)),
    Effect.as(true),
    Effect.catchAll((e) =>
      isReason("AlreadyExists")(e) ? Effect.succeed(false) : exclusive,
    ),
    Effect.ensuring(fs.remove(tmp).pipe(Effect.ignore)),
  );
};

/** The pid in a temp lock file's name (`<name>.lock.<pid>.<hex>.tmp`). */
export const tempFilePid = (entry: string): number | undefined => {
  const pid = /\.lock\.(?<pid>\d+)\.[0-9a-f]+\.tmp$/u.exec(entry)?.groups?.[
    "pid"
  ];
  return pid === undefined ? undefined : Number(pid);
};
