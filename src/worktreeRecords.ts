/**
 * @internal Checks on git's worktree records and on the dirs under
 * `.sandcastle/worktrees/`, made on the host before cleanup deletes anything.
 * A sandbox can write to both, so none of them takes git's word, or a
 * directory's name, for what something is.
 */

import { basename, dirname, join, resolve, sep } from "node:path";
import { FileSystem } from "@effect/platform";
import { Effect, Option } from "effect";
import { WorktreeError } from "./errors.js";
import { hostGitOutput } from "./hostGit.js";
import { hostRealpath } from "./hostRealpath.js";

/** The name prefix of what cleanup has moved aside to delete. */
export const CLOSING_PREFIX = ".closing-";

export const toWorktreeError = (e: {
  readonly message: string;
}): WorktreeError => new WorktreeError({ message: e.message });

/** Whether `path` is a symlink itself, wherever it leads. */
const isSymlink = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return Option.isSome(yield* Effect.option(fs.readLink(path)));
  });

/** `path`'s real path, as {@link hostRealpath} resolves it, if it has one. */
const realPathOf = (path: string): Effect.Effect<Option.Option<string>> =>
  Effect.async((resume) => {
    hostRealpath(path, (error, real) => {
      resume(
        Effect.succeed(error === null ? Option.some(real) : Option.none()),
      );
    });
  });

/** `path`'s real path, as {@link hostRealpath} resolves it, or `path` itself when it has none. */
export const realPathOrSelf = (path: string): Effect.Effect<string> =>
  realPathOf(path).pipe(Effect.map(Option.getOrElse(() => path)));

/**
 * The directory git keeps `repoDir`'s worktree records in. Fails when it is a
 * symlink, which git never makes: git would write and delete wherever it leads.
 */
export const checkedAdminRoot = (
  repoDir: string,
): Effect.Effect<string, WorktreeError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { stdout } = yield* hostGitOutput(
      ["rev-parse", "--git-common-dir"],
      repoDir,
    ).pipe(Effect.mapError(toWorktreeError));
    const root = join(
      resolve(repoDir, stdout.replace(/\r?\n$/u, "")),
      "worktrees",
    );
    if (yield* isSymlink(root)) {
      return yield* new WorktreeError({
        message: `${root} is a symlink, so Sandcastle won't manage worktrees through it. Delete the symlink, then try again.`,
      });
    }
    return root;
  });

const PRUNE_LINE_START = "Removing worktrees/";

/**
 * The record names a line of `git worktree prune --dry-run --verbose` could
 * be about: `Removing worktrees/<name>: <reason>`. Only candidates: see
 * {@link isPrunable}.
 */
export const candidateNames = (line: string): string[] => {
  if (!line.startsWith(PRUNE_LINE_START)) {
    return [];
  }
  const rest = line.slice(PRUNE_LINE_START.length);
  const names: string[] = [];
  for (
    let at = rest.indexOf(": ");
    at !== -1;
    at = rest.indexOf(": ", at + 1)
  ) {
    names.push(rest.slice(0, at));
  }
  return names.filter((name) => !/^\.{1,2}$|[\\/]/u.test(name));
};

/**
 * Whether git prunes record `name`, checked here rather than taken from
 * git's output: it isn't a directory, or it isn't locked and its worktree is
 * gone.
 */
export const isPrunable = (
  adminRoot: string,
  name: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const record = join(adminRoot, name);
    const info = yield* Effect.option(fs.stat(record));
    if (Option.isNone(info)) {
      return yield* isSymlink(record);
    }
    if ((yield* isSymlink(record)) || info.value.type !== "Directory") {
      return true;
    }
    if (
      yield* fs
        .exists(join(record, "locked"))
        .pipe(Effect.orElseSucceed(() => true))
    ) {
      return false;
    }
    const gitdir = yield* Effect.option(
      fs.readFileString(join(record, "gitdir")),
    );
    if (Option.isNone(gitdir) || gitdir.value.trim() === "") {
      return true;
    }
    const pointer = resolve(record, gitdir.value.trim());
    return !(yield* fs.exists(pointer).pipe(Effect.orElseSucceed(() => true)));
  });

/**
 * Whether `repoDir`'s `.sandcastle`, or the `worktrees` dir in it, leads
 * outside the repo (a symlinked `.sandcastle`, #470). What's there then may
 * not be Sandcastle's at all.
 */
const leadsOutOfRepo = (
  repoDir: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // Resolved as the repo is, or the same folder could be spelled two ways
    // (Windows' short names) and look like somewhere else.
    const realRepo = yield* realPathOrSelf(repoDir);
    const sandcastleDir = join(repoDir, ".sandcastle");
    for (const path of [sandcastleDir, join(sandcastleDir, "worktrees")]) {
      const present =
        (yield* isSymlink(path)) ||
        (yield* fs.exists(path).pipe(Effect.orElseSucceed(() => true)));
      if (!present) {
        return false;
      }
      const real = yield* realPathOf(path);
      if (Option.isNone(real) || !real.value.startsWith(`${realRepo}${sep}`)) {
        return true;
      }
    }
    return false;
  });

/**
 * Whether `entryPath`, a directory under `.sandcastle/worktrees/` git has no
 * worktree for, is one Sandcastle left: moved aside to be deleted, or a
 * worktree of this repository (its `.git` file leads into `adminRoot`).
 */
const isLeftoverWorktree = (
  entryPath: string,
  adminRoot: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (basename(entryPath).startsWith(CLOSING_PREFIX)) {
      return true;
    }
    const fs = yield* FileSystem.FileSystem;
    const dotGit = join(entryPath, ".git");
    if (yield* isSymlink(dotGit)) {
      return false;
    }
    const pointer = yield* Effect.option(fs.readFileString(dotGit));
    const path = Option.isSome(pointer)
      ? /^gitdir: (?<path>.+)$/u.exec(pointer.value.trim())?.groups?.["path"]
      : undefined;
    if (path === undefined) {
      return false;
    }
    const gitDir = resolve(entryPath, path);
    const root = yield* realPathOrSelf(adminRoot);
    return [adminRoot, root].some(
      (r) => gitDir.startsWith(`${r}${sep}`) || gitDir.startsWith(`${r}/`),
    );
  });

/**
 * Whether cleanup may delete a directory under `repoDir`'s
 * `.sandcastle/worktrees/` that git has no worktree for. Inside the repo,
 * any; out of it, only those it recognizes as its own.
 */
export const orphanDeletable = (
  repoDir: string,
): Effect.Effect<
  (entryPath: string) => Effect.Effect<boolean, never, FileSystem.FileSystem>,
  WorktreeError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    if (!(yield* leadsOutOfRepo(repoDir))) {
      return () => Effect.succeed(true);
    }
    const adminRoot = yield* checkedAdminRoot(repoDir);
    return (entryPath: string) => isLeftoverWorktree(entryPath, adminRoot);
  });

/**
 * Where cleanup moves `repoDir`'s worktree records to delete them: beside the
 * worktrees, or, when `.sandcastle` leads outside the repo, beside git's
 * records in its own dir, so that no record is moved out of it.
 */
export const recordsAsideDir = (
  repoDir: string,
  adminRoot: string,
): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    return (yield* leadsOutOfRepo(repoDir))
      ? dirname(adminRoot)
      : join(repoDir, ".sandcastle", "worktrees");
  });
