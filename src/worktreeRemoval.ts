/**
 * Deletes what a worktree leaves on the host: its directory, and git's record
 * of it (its admin directory, `<common dir>/worktrees/<name>`).
 *
 * A sandbox can write to both, and one of its processes may outlive it, so
 * neither is deleted where it is: the host first renames each into
 * `.sandcastle/worktrees/`, beside the worktrees, out of a sandbox's reach,
 * and deletes it there. A record is never moved out of git's own dir, so
 * when `.sandcastle` leads outside the repo, it is renamed within git's dir.
 */

import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { FileSystem } from "@effect/platform";
import type { PlatformError } from "@effect/platform/Error";
import { Console, Effect, Option } from "effect";
import { WorktreeError } from "./errors.js";
import { hostGitOutput } from "./hostGit.js";
import { resolveGitDirPins } from "./hostGitDir.js";
import {
  CLOSING_PREFIX,
  candidateNames,
  checkedAdminRoot,
  isPrunable,
  realPathOrSelf,
  recordsAsideDir,
  toWorktreeError,
} from "./worktreeRecords.js";

const isNotFound = (e: PlatformError): boolean =>
  e._tag === "SystemError" && e.reason === "NotFound";

/**
 * Renames `target` to a new name in `dir` and succeeds with it, or with
 * `None` when there is no `target`. Fails, with `target` left where it is,
 * when it can't be moved.
 */
const moveAside = (
  target: string,
  dir: string,
): Effect.Effect<Option.Option<string>, WorktreeError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const aside = join(dir, `${CLOSING_PREFIX}${randomUUID()}`);
    yield* fs.rename(target, aside);
    return Option.some(aside);
  }).pipe(
    Effect.catchIf(isNotFound, () => Effect.succeed(Option.none())),
    Effect.mapError(
      (e) =>
        new WorktreeError({
          message: `Kept ${target}: Sandcastle deletes it only once it has moved it aside, and couldn't (${e.message}). That happens when it is on another drive, or when a program has a file in it open. Close what's using it, then delete it and run \`git worktree prune\` yourself.`,
        }),
    ),
  );

/** Undoes a {@link moveAside}, best-effort. */
const moveBack = (
  moved: Option.Option<string>,
  target: string,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (Option.isSome(moved)) {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.rename(moved.value, target).pipe(Effect.ignore);
    }
  });

/** Deletes what {@link moveAside} moved. A failure only warns: the next prune tries again. */
const deleteMoved = (
  moved: Option.Option<string>,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (Option.isNone(moved)) {
      return;
    }
    const fs = yield* FileSystem.FileSystem;
    yield* fs
      .remove(moved.value, { recursive: true, force: true })
      .pipe(
        Effect.catchAll((e) =>
          Console.warn(`Could not delete ${moved.value}: ${e.message}`),
        ),
      );
  });

/**
 * Deletes a directory under `.sandcastle/worktrees/` that is no worktree:
 * moved aside first, unless an earlier removal already did that.
 */
export const removeOrphan = (
  entryPath: string,
): Effect.Effect<void, WorktreeError, FileSystem.FileSystem> =>
  basename(entryPath).startsWith(CLOSING_PREFIX)
    ? deleteMoved(Option.some(entryPath))
    : moveAside(entryPath, dirname(entryPath)).pipe(
        Effect.flatMap(deleteMoved),
      );

/**
 * What `git worktree prune` does: deletes the records of worktrees that are
 * gone, unless locked. Git says which; this moves them aside and deletes them.
 */
export const pruneRecords = (
  repoDir: string,
): Effect.Effect<void, WorktreeError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const adminRoot = yield* checkedAdminRoot(repoDir);
    const { stdout, stderr } = yield* hostGitOutput(
      ["worktree", "prune", "--dry-run", "--verbose"],
      repoDir,
    ).pipe(Effect.mapError(toWorktreeError));
    // Which of the two git prints this to depends on its version.
    const candidates = new Set(
      `${stdout}\n${stderr}`
        .split(/\r?\n/u)
        .flatMap((line) => candidateNames(line)),
    );
    const names: string[] = [];
    for (const name of candidates) {
      if (yield* isPrunable(adminRoot, name)) {
        names.push(name);
      }
    }
    if (names.length === 0) {
      return;
    }
    const aside = yield* recordsAsideDir(repoDir, adminRoot);
    yield* fs
      .makeDirectory(aside, { recursive: true })
      .pipe(Effect.mapError(toWorktreeError));
    for (const name of names) {
      yield* deleteMoved(yield* moveAside(join(adminRoot, name), aside));
    }
  });

/** The record of the worktree at `worktreePath`, checked to be its own and not locked. */
const adminDirOf = (
  worktreePath: string,
): Effect.Effect<string, WorktreeError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pins = yield* resolveGitDirPins(worktreePath, ["worktree", "remove"]);
    const adminDir = pins["GIT_DIR"];
    if (adminDir === undefined) {
      return yield* new WorktreeError({
        message: `${worktreePath} is not a git worktree`,
      });
    }
    const backPointer = yield* fs.readFileString(join(adminDir, "gitdir"));
    const recorded = dirname(resolve(adminDir, backPointer.trim()));
    if (
      (yield* realPathOrSelf(recorded)) !==
      (yield* realPathOrSelf(worktreePath))
    ) {
      return yield* new WorktreeError({
        message: `${adminDir} is the record of ${recorded}, not of ${worktreePath}`,
      });
    }
    if (yield* fs.exists(join(adminDir, "locked"))) {
      return yield* new WorktreeError({
        message: `${worktreePath} is locked (git worktree lock)`,
      });
    }
    return adminDir;
  }).pipe(Effect.mapError(toWorktreeError));

/**
 * What `git worktree remove --force` does to `<repo>/.sandcastle/worktrees/<name>`:
 * deletes the worktree and its record, unless it is locked. Fails with the
 * worktree still in place when it can't be moved aside.
 */
export const removeWorktree = (
  worktreePath: string,
): Effect.Effect<void, WorktreeError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const worktreesDir = dirname(worktreePath);
    const repoDir = dirname(dirname(worktreesDir));
    const present = yield* fs
      .exists(worktreePath)
      .pipe(Effect.mapError(toWorktreeError));
    if (!present) {
      return yield* pruneRecords(repoDir);
    }
    const adminDir = yield* adminDirOf(worktreePath);
    const recordsAside = yield* recordsAsideDir(
      repoDir,
      yield* checkedAdminRoot(repoDir),
    );
    const worktree = yield* moveAside(worktreePath, worktreesDir);
    // Both are moved before either is deleted: a deletion can take a while,
    // and until its record has gone git thinks the branch is checked out.
    // If the record can't be moved, the worktree goes back, so both stay.
    const record = yield* moveAside(adminDir, recordsAside).pipe(
      Effect.tapError(() => moveBack(worktree, worktreePath)),
    );
    yield* deleteMoved(worktree);
    yield* deleteMoved(record);
  });
