import { Clock, Console, Effect, Option } from "effect";
import type { Either } from "effect";
import { FileSystem } from "@effect/platform";
import { randomBytes } from "node:crypto";
import { join, normalize } from "node:path";
import { WorktreeError, WorktreeTimeoutError, withTimeout } from "./errors.js";
import type { HostGitOptions } from "./hostGit.js";
import { hostGit } from "./hostGit.js";
import { hostRealpath } from "./hostRealpath.js";

/** How long creating (or pruning) worktrees may take unless `timeouts.worktreeCreationMs` says otherwise. */
const DEFAULT_WORKTREE_CREATION_MS = 30_000;

/**
 * Git global flags that prevent `git worktree add -b` from writing upstream
 * tracking config to `.git/config`. Without these, a user's global
 * `branch.autoSetupMerge` or `push.autoSetupRemote` can cause a config write
 * that races with other processes holding `.git/config.lock`.
 */
const NO_CONFIG_LOCK_FLAGS = [
  "-c",
  "branch.autoSetupMerge=false",
  "-c",
  "push.autoSetupRemote=false",
];

const pad = (n: number) => String(n).padStart(2, "0");

/** Format a timestamp as YYYYMMDD-HHMMSS */
const formatTimestamp = (date: Date): string =>
  `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
  `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

/**
 * Short random hex suffix appended to generated temp branch names. Three
 * bytes (six hex chars) is enough entropy to keep concurrent `run()` /
 * `RunResult.fork()` calls within the same second from colliding on branch
 * names — the second-granularity timestamp alone is not (see ADR 0018).
 */
const randomBranchSuffix = (): string => randomBytes(3).toString("hex");

/**
 * Sanitize a name for use in branch names and directory names. One dash per
 * UTF-16 unit, as before the `u` flag, so names with astral characters (e.g.
 * emoji) keep mapping to the same branches and worktree directories.
 */
export const sanitizeName = (name: string): string =>
  name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/gu, (char) => "-".repeat(char.length));

const execGit = (
  args: string[],
  cwd: string,
  options?: HostGitOptions,
): Effect.Effect<string, WorktreeError> =>
  hostGit(args, cwd, options).pipe(
    Effect.mapError((e) => new WorktreeError({ message: e.message })),
  );

/**
 * Generates a temporary branch name.
 * When name is provided: `sandcastle/<sanitized-name>/<YYYYMMDD-HHMMSS>-<random>`.
 * Otherwise: `sandcastle/<YYYYMMDD-HHMMSS>-<random>`.
 *
 * The random suffix prevents collisions between concurrent calls within the
 * same wall-clock second — relevant for fan-out via `RunResult.fork()` and
 * for plain `Promise.all([run(), run()])` callers.
 */
export const generateTempBranchName = (name?: string): string => {
  const ts = formatTimestamp(new Date());
  const suffix = randomBranchSuffix();
  if (name !== undefined && name !== "") {
    return `sandcastle/${sanitizeName(name)}/${ts}-${suffix}`;
  }
  return `sandcastle/${ts}-${suffix}`;
};

/** Returns the name of the currently checked-out branch in the given repo directory. */
export const getCurrentBranch = (
  repoDir: string,
): Effect.Effect<string, WorktreeError> =>
  execGit(["rev-parse", "--abbrev-ref", "HEAD"], repoDir).pipe(
    Effect.map((output) => output.trim()),
  );

export interface WorktreeInfo {
  path: string;
  branch: string;
}

/** A single entry parsed from `git worktree list --porcelain`. */
export interface WorktreeEntry {
  path: string;
  /** `null` for a detached HEAD (e.g. mid-rebase). */
  branch: string | null;
}

/**
 * Normalizes path separators to forward slashes, and a leading Windows drive
 * letter to upper case.
 *
 * `git worktree list --porcelain` reports paths with forward slashes and an
 * upper-case drive letter on every platform, but `node:path.join` produces
 * backslashes on Windows, and the repo dir keeps its drive letter as the user
 * typed it (cmd.exe's `cd /d c:\repo` gives `c:\repo`). Comparing the two
 * without normalizing fails on Windows, so all path comparisons in this module
 * run both sides through this first. Folder names that differ only in case
 * are not normalized.
 */
const normalizePath = (p: string): string =>
  p.replaceAll("\\", "/").replace(/^[a-z]:/u, (drive) => drive.toUpperCase());

/**
 * Finds an existing worktree that collides with `branch` or `worktreePath`.
 *
 * Matches by branch first, then falls back to a path match — covering the
 * mid-rebase detached-HEAD case where git reports a `null` branch. A path
 * match can also be another branch's worktree (folder names replace "/" with
 * "-"); the caller must check its branch. The path fallback normalizes
 * separators so it works on Windows.
 */
export const findCollidingWorktree = (
  existing: readonly WorktreeEntry[],
  branch: string,
  worktreePath: string,
): WorktreeEntry | undefined =>
  existing.find((wt) => wt.branch === branch) ??
  existing.find((wt) => normalizePath(wt.path) === normalizePath(worktreePath));

/**
 * Whether `worktreePath` lives under `worktreesDir` (i.e. is a worktree managed
 * by sandcastle rather than the main working tree or an external worktree).
 * Separators are normalized so the check holds on Windows.
 */
export const isManagedWorktreePath = (
  worktreePath: string,
  worktreesDir: string,
): boolean =>
  normalizePath(worktreePath).startsWith(normalizePath(worktreesDir));

/**
 * Whether a directory entry under `.sandcastle/worktrees/` is orphaned — not
 * present in the set of active worktree paths reported by git. Both sides are
 * normalized so paths from `join` (backslashes on Windows) match git's
 * forward-slash output.
 */
export const isOrphanedWorktreePath = (
  entryPath: string,
  activeWorktreePaths: Iterable<string>,
): boolean => {
  const normalizedEntry = normalizePath(entryPath);
  for (const active of activeWorktreePaths) {
    if (normalizePath(active) === normalizedEntry) {
      return false;
    }
  }
  return true;
};

/** Parses `git worktree list --porcelain` output into structured entries. */
const listWorktrees = (
  repoDir: string,
): Effect.Effect<WorktreeEntry[], WorktreeError> =>
  execGit(["worktree", "list", "--porcelain"], repoDir).pipe(
    Effect.map((output) => {
      const entries: WorktreeEntry[] = [];
      let currentPath: string | null = null;
      let currentBranch: string | null = null;

      for (const line of output.split("\n")) {
        if (line.startsWith("worktree ")) {
          if (currentPath !== null) {
            entries.push({ path: currentPath, branch: currentBranch });
          }
          currentPath = line.slice("worktree ".length).trim();
          currentBranch = null;
        } else if (line.startsWith("branch ")) {
          // "branch refs/heads/my-branch" -> "my-branch"
          currentBranch = line.slice("branch refs/heads/".length).trim();
        }
      }

      if (currentPath !== null) {
        entries.push({ path: currentPath, branch: currentBranch });
      }

      return entries;
    }),
  );

/**
 * Fails a worktree `operation` on `repoDir` with `WorktreeTimeoutError` once
 * it has run for `timeoutMs` (default 30 s).
 */
const withWorktreeTimeout = (
  repoDir: string,
  operation: "create" | "prune",
  timeoutMs = DEFAULT_WORKTREE_CREATION_MS,
) =>
  withTimeout(
    timeoutMs,
    () =>
      new WorktreeTimeoutError({
        message: `Worktree ${operation === "create" ? "creation" : "prune"} timed out after ${timeoutMs}ms`,
        timeoutMs,
        path: repoDir,
        operation,
      }),
  );

/** HEAD's commit sha in `worktreePath`, or "" when it can't be read. */
const headSha = (worktreePath: string): Effect.Effect<string> =>
  execGit(["rev-parse", "HEAD"], worktreePath).pipe(
    Effect.map((s) => s.trim()),
    Effect.orElseSucceed(() => ""),
  );

/**
 * git's error from a failed command, without its `hint:` advice lines (how
 * to resolve a divergence, say), which are noise in a one-line report. Git
 * already strips credentials from the remote URLs it prints.
 */
const gitReason = (error: WorktreeError): string =>
  error.message
    .split("\n")
    .filter((line) => !line.startsWith("hint:"))
    .join("\n")
    .trim();

/**
 * Says why `git fetch origin <branch>` failed on reuse. A repo with no
 * `origin`, or a branch never pushed, has nothing to be behind: a log.
 * Anything else (an unreachable host, authentication, a bad remote URL)
 * leaves the worktree possibly behind origin: a warning with git's error.
 */
const reportFailedFetch = (
  worktreePath: string,
  branch: string,
  error: WorktreeError,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const hasOrigin = yield* execGit(
      ["remote", "get-url", "origin"],
      worktreePath,
    ).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    const reason = gitReason(error);
    if (!hasOrigin) {
      yield* Console.log(
        `No origin to refresh from (reusing worktree at ${worktreePath} as-is, branch '${branch}')`,
      );
    } else if (reason.includes("couldn't find remote ref")) {
      // git runs under LC_ALL=C (hostGit), so its wording is stable.
      yield* Console.log(
        `Branch '${branch}' is not on origin yet (reusing worktree at ${worktreePath} as-is)`,
      );
    } else {
      yield* Console.warn(
        `Could not fetch '${branch}' from origin, so the worktree at ${worktreePath} is reused as-is and may be behind origin/${branch}: ${reason}`,
      );
    }
  });

const fetchFromOrigin = (
  worktreePath: string,
  branch: string,
  deadline: number,
): Effect.Effect<Either.Either<string, WorktreeError>> =>
  Effect.gen(function* () {
    // Fetch is best effort. Leave half the remaining creation budget for
    // reuse, even if the worktree checks have already taken some time.
    const remaining = deadline - (yield* Clock.currentTimeMillis);
    const fetchMs = Math.max(
      0,
      Math.floor(Math.min(remaining, DEFAULT_WORKTREE_CREATION_MS) / 2),
    );
    return yield* execGit(
      [...NO_CONFIG_LOCK_FLAGS, "fetch", "origin", branch],
      worktreePath,
      { interruptible: true },
    ).pipe(
      withTimeout(
        fetchMs,
        () =>
          new WorktreeError({
            message: `git fetch timed out after ${fetchMs}ms`,
          }),
      ),
      Effect.either,
    );
  });

/**
 * On the clean-reuse path, fetches `origin/<branch>` into the worktree and
 * fast-forwards local HEAD. Skipped silently (with an explanatory log) when:
 *
 * - HEAD is not attached to `<branch>` — a mid-rebase worktree paused at an
 *   `edit`/`exec`/`break` instruction has a clean working tree but a detached
 *   HEAD pointing at the pause point. `git merge --ff-only` there would
 *   silently advance HEAD past the pause and break `git rebase --continue`;
 * - there is no `origin`, or the branch is not on it yet (never pushed) —
 *   there is nothing to be behind, so this is a plain log;
 * - the fetch fails for any other reason (unreachable network,
 *   authentication, a bad remote URL) — the worktree is reused as-is, never breaking the run,
 *   with a warning carrying git's error, since the run may build on a base
 *   that is behind origin; or
 * - the local branch has diverged from `origin/<branch>` (unpushed commits +
 *   moved origin), in which case `--ff-only` refuses and the unpushed work
 *   is preserved exactly as it was, again with a warning carrying git's
 *   error: origin's new commits are not in the worktree.
 *
 * Errors here are non-fatal by design (ADR 0003): the worst case is the same
 * stale-but-usable worktree the caller would have had before this refresh
 * existed.
 */
const fastForwardFromOrigin = (
  worktreePath: string,
  branch: string,
  deadline: number,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    // `symbolic-ref --quiet HEAD` exits non-zero when HEAD is detached;
    // map both failure and an unexpected target to "" so the predicate
    // below treats them the same as "not on this branch".
    const headRef = yield* execGit(
      ["symbolic-ref", "--quiet", "HEAD"],
      worktreePath,
    ).pipe(
      Effect.map((s) => s.trim()),
      Effect.orElseSucceed(() => ""),
    );
    if (headRef !== `refs/heads/${branch}`) {
      yield* Console.log(
        `Reusing worktree at ${worktreePath} (branch '${branch}') — HEAD is not on '${branch}', skipping origin refresh`,
      );
      return;
    }
    const fetchResult = yield* fetchFromOrigin(worktreePath, branch, deadline);
    if (fetchResult._tag === "Left") {
      yield* reportFailedFetch(worktreePath, branch, fetchResult.left);
      return;
    }
    const before = yield* headSha(worktreePath);
    const mergeResult = yield* execGit(
      [...NO_CONFIG_LOCK_FLAGS, "merge", "--ff-only", `origin/${branch}`],
      worktreePath,
    ).pipe(Effect.either);
    if (mergeResult._tag === "Left") {
      yield* Console.warn(
        `Branch '${branch}' has diverged from origin, so the worktree at ${worktreePath} is reused as-is, without origin/${branch}'s new commits: ${gitReason(mergeResult.left)}`,
      );
      return;
    }
    const after = yield* headSha(worktreePath);
    yield* Console.log(
      before && after && before !== after
        ? `Fast-forwarded worktree at ${worktreePath} (branch '${branch}') to origin/${branch}`
        : `Reusing existing worktree at ${worktreePath} (branch '${branch}')`,
    );
  });

interface BranchWorktree {
  readonly branch: string;
  readonly baseBranch: string | undefined;
  readonly worktreesDir: string;
  readonly deadline: number;
}

/**
 * Reuses a worktree that already has `branch` checked out, when Sandcastle
 * manages it (under `.sandcastle/worktrees/`): a clean one is fast-forwarded
 * from origin, a dirty one is reused with a warning. A branch checked out in
 * the main working tree or an external worktree is an error.
 */
const reuseCollidingWorktree = (
  collision: { readonly path: string },
  { branch, worktreesDir, deadline }: BranchWorktree,
): Effect.Effect<WorktreeInfo, WorktreeError> =>
  Effect.gen(function* () {
    // Only reuse worktrees managed by sandcastle (under .sandcastle/worktrees/)
    if (isManagedWorktreePath(collision.path, worktreesDir)) {
      const dirty = yield* hasUncommittedChanges(collision.path);
      yield* dirty
        ? Console.warn(
            `Reusing worktree at ${collision.path} (branch '${branch}') — worktree has uncommitted changes`,
          )
        : fastForwardFromOrigin(collision.path, branch, deadline);
      // git reports forward slashes even on Windows; return a
      // platform-native path so downstream join/fs calls stay consistent.
      return { path: normalize(collision.path), branch };
    }
    // Branch is checked out in the main working tree or external worktree
    return yield* new WorktreeError({
      message:
        `Branch '${branch}' is already checked out in worktree at '${collision.path}'. ` +
        `Sandcastle's branch and merge-to-head strategies run the agent in a git worktree under .sandcastle/worktrees/, ` +
        `and git refuses to check out the same branch in two worktrees at once (HEAD would become ambiguous). ` +
        `Pick a different branch, or switch the main working tree to a different branch before re-running.`,
    });
  });

/**
 * Adds a worktree for an explicit branch, creating the branch from
 * `baseBranch` (default `HEAD`) when it doesn't exist yet.
 */
const addBranchWorktree = (
  repoDir: string,
  worktreePath: string,
  target: { readonly branch: string; readonly baseBranch: string | undefined },
): Effect.Effect<string, WorktreeError> =>
  execGit(
    [...NO_CONFIG_LOCK_FLAGS, "worktree", "add", worktreePath, target.branch],
    repoDir,
  ).pipe(
    Effect.catchAll((e) => {
      if (e.message.includes("invalid reference")) {
        return execGit(
          [
            ...NO_CONFIG_LOCK_FLAGS,
            "worktree",
            "add",
            "-b",
            target.branch,
            worktreePath,
            target.baseBranch ?? "HEAD",
          ],
          repoDir,
        );
      }
      return Effect.fail(e);
    }),
  );

/**
 * The error for a branch whose worktree folder is held by another branch.
 * Folder names replace "/" with "-", so `feature/x` and `feature-x` share
 * one; reusing it would put the run on the wrong branch.
 */
const folderTakenError = (
  branch: string,
  path: string,
  holder: string,
): WorktreeError =>
  new WorktreeError({
    message:
      `Branch '${branch}' needs the worktree at '${normalize(path)}', but branch '${holder}' is checked out there. ` +
      `Worktree folders replace "/" with "-", so the two branches map to the same folder. ` +
      `Pick a branch name that maps to a different folder, or remove that worktree first.`,
  });

/**
 * Adds a worktree for an explicit branch, or reuses the worktree that
 * already has it checked out (see reuseCollidingWorktree).
 */
const addOrReuseBranchWorktree = (
  repoDir: string,
  worktreePath: string,
  target: BranchWorktree,
): Effect.Effect<WorktreeInfo, WorktreeError> =>
  Effect.gen(function* () {
    const { branch } = target;
    // Proactively detect collision before git produces a confusing error.
    // Match by branch first; fall back to target path (covers mid-rebase
    // detached-HEAD state where the branch field is null). A path match on
    // a different branch is that branch's worktree, never ours to reuse.
    const existing = yield* listWorktrees(repoDir);
    const collision = findCollidingWorktree(existing, branch, worktreePath);
    if (collision) {
      const holder = collision.branch;
      if (holder !== null && holder !== branch) {
        return yield* folderTakenError(branch, collision.path, holder);
      }
      return yield* reuseCollidingWorktree(collision, target);
    }
    yield* addBranchWorktree(repoDir, worktreePath, target);
    return { path: worktreePath, branch };
  });

/** Adds a worktree on a new temporary branch forked from `HEAD`. */
const addTempBranchWorktree = (
  repoDir: string,
  worktreePath: string,
  branch: string,
): Effect.Effect<string, WorktreeError> =>
  execGit(
    [
      ...NO_CONFIG_LOCK_FLAGS,
      "worktree",
      "add",
      "-b",
      branch,
      worktreePath,
      "HEAD",
    ],
    repoDir,
  ).pipe(
    Effect.catchAll((e) => {
      if (
        e.message.includes("already checked out") ||
        e.message.includes("already exists")
      ) {
        return Effect.fail(
          new WorktreeError({
            message:
              `Branch '${branch}' is already checked out in another worktree. ` +
              `Use a different branch name, or wait for the other run to finish.`,
          }),
        );
      }
      return Effect.fail(e);
    }),
  );

/**
 * Creates a git worktree at `.sandcastle/worktrees/<name>/`.
 *
 * - If `branch` is specified, checks out that branch.
 * - If not, creates a temporary branch: `tempBranch` when given (a name the
 *   caller already generated with `generateTempBranchName` and showed to the
 *   user), otherwise a fresh `generateTempBranchName(name)`.
 *
 * When `branch` collides with an existing managed worktree:
 * - Clean → reuses the existing worktree and fast-forwards it from
 *   `origin/<branch>` when it is strictly behind (ADR 0003). A failed fetch
 *   or a diverged branch is non-fatal and falls back to plain reuse.
 * - Dirty (uncommitted changes) → reuses with a console warning, no refresh.
 *
 * Collisions with the main working tree or external worktrees always throw,
 * as does a worktree folder held by another branch (`feature/x` and
 * `feature-x` share the folder `feature-x`).
 *
 * Fails with `WorktreeTimeoutError` after `timeoutMs` (default 30 s).
 */
export const create = (
  repoDir: string,
  opts?: {
    branch?: string;
    baseBranch?: string;
    name?: string;
    tempBranch?: string;
    timeoutMs?: number;
  },
): Effect.Effect<
  WorktreeInfo,
  WorktreeError | WorktreeTimeoutError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const deadline =
      (yield* Clock.currentTimeMillis) +
      (opts?.timeoutMs ?? DEFAULT_WORKTREE_CREATION_MS);
    const fs = yield* FileSystem.FileSystem;
    const worktreesDir = join(repoDir, ".sandcastle", "worktrees");
    yield* fs
      .makeDirectory(worktreesDir, { recursive: true })
      .pipe(Effect.mapError((e) => new WorktreeError({ message: e.message })));

    const explicitBranch = opts?.branch;
    const hasExplicitBranch =
      explicitBranch !== undefined && explicitBranch !== "";
    const branch = hasExplicitBranch
      ? explicitBranch
      : (opts?.tempBranch ?? generateTempBranchName(opts?.name));
    const worktreePath = join(worktreesDir, branch.replaceAll("/", "-"));

    if (hasExplicitBranch) {
      return yield* addOrReuseBranchWorktree(repoDir, worktreePath, {
        branch,
        baseBranch: opts?.baseBranch,
        worktreesDir,
        deadline,
      });
    }
    yield* addTempBranchWorktree(repoDir, worktreePath, branch);
    return { path: worktreePath, branch };
  }).pipe(withWorktreeTimeout(repoDir, "create", opts?.timeoutMs));

/**
 * Returns true if the worktree at `worktreePath` has any uncommitted changes:
 * unstaged modifications, staged changes, or untracked files.
 */
export const hasUncommittedChanges = (
  worktreePath: string,
): Effect.Effect<boolean, WorktreeError> =>
  execGit(["status", "--porcelain"], worktreePath).pipe(
    Effect.map((output) => output.trim().length > 0),
  );

/**
 * What cleanup knows about a worktree's uncommitted changes. `"unknown"`
 * means git could not tell, so the worktree must be treated as dirty.
 */
export type WorktreeChanges = "clean" | "dirty" | "unknown";

/**
 * The check cleanup runs before it removes a worktree. Only `"clean"` allows
 * removal: on `"dirty"` or `"unknown"` the caller keeps the worktree and
 * returns its path as `preservedWorktreePath`. When git can't check, this
 * warns with git's error and the path, so the kept worktree is explained.
 */
export const checkWorktreeChanges = (
  worktreePath: string,
): Effect.Effect<WorktreeChanges> =>
  hasUncommittedChanges(worktreePath).pipe(
    Effect.map((dirty): WorktreeChanges => (dirty ? "dirty" : "clean")),
    Effect.catchAll((error) =>
      Console.warn(
        `Could not check worktree for uncommitted changes (${error.message}); preserved at ${worktreePath}`,
      ).pipe(Effect.as<WorktreeChanges>("unknown")),
    ),
  );

/**
 * Removes a worktree and its git metadata.
 *
 * The `worktreePath` must be a path inside `.sandcastle/worktrees/` so that
 * the main repository directory can be derived from it.
 */
export const remove = (
  worktreePath: string,
): Effect.Effect<void, WorktreeError> => {
  // Derive the main repo dir: worktreePath = <repoDir>/.sandcastle/worktrees/<name>
  const repoDir = join(worktreePath, "..", "..", "..");
  return execGit(["worktree", "remove", "--force", worktreePath], repoDir).pipe(
    Effect.asVoid,
  );
};

/**
 * Deletes a merge-to-head temp branch unless it holds work found nowhere else.
 *
 * The branch is deleted when every commit on it is also reachable from some
 * other local branch (it never got commits, or they were merged back). When
 * it has commits of its own (an agent committed and then the run failed, or
 * the merge back failed) it is kept so that work isn't lost, and the count of
 * those commits is returned. A branch that no longer exists counts as deleted.
 *
 * Must be called after the worktree on the branch has been removed.
 */
export const deleteTempBranchIfUnused = (
  repoDir: string,
  branch: string,
): Effect.Effect<{ readonly unmergedCommits: number }, WorktreeError> =>
  Effect.gen(function* () {
    const ref = `refs/heads/${branch}`;
    const exists = yield* execGit(
      ["show-ref", "--verify", "--quiet", ref],
      repoDir,
    ).pipe(
      Effect.as(true),
      Effect.catchAll(() => Effect.succeed(false)),
    );
    if (!exists) {
      return { unmergedCommits: 0 };
    }

    const count = yield* execGit(
      // `--exclude` patterns for `--branches` are matched without `refs/heads/`.
      [
        "rev-list",
        "--count",
        ref,
        "--not",
        `--exclude=${branch}`,
        "--branches",
      ],
      repoDir,
    );
    const unmergedCommits = Number.parseInt(count.trim(), 10) || 0;
    if (unmergedCommits > 0) {
      return { unmergedCommits };
    }

    yield* execGit(["branch", "-D", branch], repoDir);
    return { unmergedCommits: 0 };
  });

/** The entries of `dir`, or null when it doesn't exist. */
const readEntriesIfPresent = (
  fs: FileSystem.FileSystem,
  dir: string,
): Effect.Effect<string[] | null, WorktreeError> =>
  fs.readDirectory(dir).pipe(
    Effect.map((es): string[] | null => es),
    Effect.catchSome((e) =>
      e._tag === "SystemError" && e.reason === "NotFound"
        ? Option.some(Effect.succeed(null as string[] | null))
        : Option.none(),
    ),
    Effect.mapError((e) => new WorktreeError({ message: e.message })),
  );

/** The paths of the worktrees git knows about, as `git worktree list` prints them. */
const listActiveWorktreePaths = (
  repoDir: string,
): Effect.Effect<Set<string>, WorktreeError> =>
  execGit(["worktree", "list", "--porcelain"], repoDir).pipe(
    Effect.map(
      (worktreeList) =>
        new Set(
          worktreeList
            .split("\n")
            .filter((line) => line.startsWith("worktree "))
            .map((line) => line.slice("worktree ".length).trim()),
        ),
    ),
  );

/** `dir`'s real path, as {@link hostRealpath} resolves it, or `dir` itself when it has none. */
const realPathOrSelf = (dir: string): Effect.Effect<string> =>
  Effect.async((resume) => {
    hostRealpath(dir, (error, real) => {
      resume(Effect.succeed(error === null ? real : dir));
    });
  });

/** Removes `dir` and everything in it. */
const removeDir = (
  fs: FileSystem.FileSystem,
  dir: string,
): Effect.Effect<void, WorktreeError> =>
  fs.remove(dir, { recursive: true, force: true }).pipe(
    Effect.mapError(
      (e) =>
        new WorktreeError({
          message: `Failed to remove ${dir}: ${e.message}`,
        }),
    ),
  );

/**
 * Prunes stale git worktree metadata and removes orphaned directories under
 * `.sandcastle/worktrees/`.
 *
 * Fails with `WorktreeTimeoutError` after `timeoutMs` (default 30 s).
 */
export const pruneStale = (
  repoDir: string,
  opts?: { timeoutMs?: number },
): Effect.Effect<
  void,
  WorktreeError | WorktreeTimeoutError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    // Let git clean up metadata for worktrees whose directories are gone
    yield* execGit(["worktree", "prune"], repoDir);

    const worktreesDir = join(repoDir, ".sandcastle", "worktrees");

    const entries = yield* readEntriesIfPresent(fs, worktreesDir);
    if (entries === null) {
      return;
    }

    // `git worktree list` canonicalizes paths via realpath. If repoDir or
    // .sandcastle is a symlink, or (on Windows) spelled with an 8.3 short
    // name, joining the un-canonicalized prefix produces strings that never
    // match git's output, and every active worktree looks orphaned. Resolve
    // the prefix once so the Set lookup below works.
    const realWorktreesDir = yield* realPathOrSelf(worktreesDir);

    const activeWorktreePaths = yield* listActiveWorktreePaths(repoDir);

    // Remove any directory under .sandcastle/worktrees/ that is not an active worktree
    for (const entry of entries) {
      const entryPath = join(realWorktreesDir, entry);
      const isDir = yield* fs.stat(entryPath).pipe(
        Effect.map((s) => s.type === "Directory"),
        Effect.catchAll(() => Effect.succeed(false)),
      );
      if (isDir && isOrphanedWorktreePath(entryPath, activeWorktreePaths)) {
        yield* removeDir(fs, entryPath);
      }
    }
  }).pipe(withWorktreeTimeout(repoDir, "prune", opts?.timeoutMs));
