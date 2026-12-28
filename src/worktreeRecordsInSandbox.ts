/**
 * What git in a container sandbox reads as each linked worktree's location.
 *
 * Each linked worktree of a repo has a record, `<common dir>/worktrees/<name>`,
 * whose `gitdir` file names the worktree's `.git` on the host. A container
 * sandbox mounts its own worktree at `SANDBOX_REPO_DIR`, not at its host path,
 * and no other worktree at all, so git there finds none of those paths and
 * takes every worktree for one deleted by hand: `git worktree prune` deletes
 * its record through the writable `.git` mount, and `git worktree repair`
 * rewrites its `gitdir` (#854). The `gitdir` files are mounted read-only
 * already (`protectGitControlFiles`); this shows git in the sandbox a copy of
 * each that names a path it finds. The sandbox's own names its `.git` at
 * `SANDBOX_REPO_DIR`. Each other one names a stand-in `.git` file under
 * `OTHER_WORKTREES_SANDBOX_DIR` that points back at its record, so git in the
 * sandbox still knows the worktree, and the branch checked out in it. The
 * host's files are never changed.
 *
 * A native sandbox (`bwrap()`, `seatbelt()`) mounts every path at its host
 * path, where the host's `gitdir` files are right, so it is left alone.
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix } from "node:path";
import { Effect, Option } from "effect";
import { WorktreeError } from "./errors.js";
import { gitDirsOf, gitMountsAtStart } from "./gitMountsAtStart.js";
import { listDir, realPath, statOf } from "./gitMountFs.js";
import { isNativeSandboxProvider } from "./nativeSandboxProvider.js";
import type { GitMount } from "./protectGitMounts.js";
import type { SandboxProvider } from "./SandboxProvider.js";

/** Where a container sandbox finds the stand-in `.git` of each other linked worktree. */
export const OTHER_WORKTREES_SANDBOX_DIR = "/.sandcastle-other-worktrees";

const toMountPath = (p: string): string =>
  process.platform === "win32" ? p.replaceAll("\\", "/") : p;

/** The real path of each linked worktree's record under `commonDir`. */
const recordsOf = (commonDir: string) =>
  Effect.gen(function* () {
    const worktrees = join(commonDir, "worktrees");
    const records: string[] = [];
    for (const name of Option.getOrElse(yield* listDir(worktrees), () => [])) {
      const real = yield* realPath(join(worktrees, name));
      const stat = Option.isSome(real)
        ? yield* statOf(real.value)
        : Option.none();
      if (
        Option.isSome(real) &&
        Option.isSome(stat) &&
        stat.value.isDirectory()
      ) {
        records.push(real.value);
      }
    }
    return records;
  });

/** The host dir a sandbox works in, and where the sandbox has it. */
interface Workspace {
  readonly worktreeOrRepoPath: string;
  readonly sandboxRepoDir: string;
  /** The user's repo, whose `.sandcastle/.env` Sandcastle reads. */
  readonly hostRepoDir: string;
}

/** A file to write into the temp dir, as a `/`-separated path in it. */
interface Rewrite {
  readonly file: string;
  readonly contents: string;
}

/**
 * The rewrites for one record whose `gitdir` the sandbox sees at
 * `gitdirSandboxPath`: the copy of its `gitdir`, and for another worktree
 * than the sandbox's own (`ownIn`, where the sandbox has it), its stand-in
 * `.git`.
 */
const rewritesFor = (
  record: string,
  gitdirSandboxPath: string,
  ownIn: string | undefined,
): { readonly gitdir: Rewrite; readonly all: readonly Rewrite[] } => {
  const name = basename(record);
  if (ownIn !== undefined) {
    const gitdir = {
      file: "gitdir",
      contents: `${posix.join(ownIn, ".git")}\n`,
    };
    return { gitdir, all: [gitdir] };
  }
  const gitdir = {
    file: posix.join("gitdir-of", name),
    contents: `${posix.join(OTHER_WORKTREES_SANDBOX_DIR, name, ".git")}\n`,
  };
  const standIn = {
    file: posix.join("worktrees", name, ".git"),
    contents: `gitdir: ${posix.dirname(gitdirSandboxPath)}\n`,
  };
  return { gitdir, all: [gitdir, standIn] };
};

const writeError = (e: unknown): WorktreeError =>
  new WorktreeError({
    message: `Failed to write the sandbox's copies of the worktree records: ${e instanceof Error ? e.message : String(e)}`,
  });

/** Writes each rewrite into a new temp dir, and returns the dir. */
const writeRewrites = (
  rewrites: readonly Rewrite[],
): Effect.Effect<string, WorktreeError> =>
  Effect.gen(function* () {
    const dir = yield* Effect.tryPromise({
      try: () => mkdtemp(join(tmpdir(), "sandcastle-records-")),
      catch: writeError,
    });
    const files = rewrites.map((r) => ({
      path: join(dir, ...r.file.split("/")),
      contents: r.contents,
    }));
    yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          files.map((f) => mkdir(dirname(f.path), { recursive: true })),
        ),
      catch: writeError,
    }).pipe(
      Effect.andThen(
        Effect.tryPromise({
          try: () =>
            Promise.all(files.map((f) => writeFile(f.path, f.contents))),
          catch: writeError,
        }),
      ),
      Effect.tapError(() =>
        Effect.promise(() => rm(dir, { recursive: true, force: true })),
      ),
    );
    return dir;
  });

/**
 * The rewrites for each worktree record whose `gitdir` a read-only mount in
 * `mounts` shows, and which of them each such mount's host path shows instead.
 */
const rewritesOf = (mounts: readonly GitMount[], workspace: Workspace) =>
  Effect.gen(function* () {
    const { commonDir, ownAdminDir } = yield* gitDirsOf(
      workspace.worktreeOrRepoPath,
    );
    const records = Option.isSome(commonDir)
      ? yield* recordsOf(commonDir.value)
      : [];
    // A record's `gitdir` host path -> the rewrite shown in its place.
    const shownInstead = new Map<string, Rewrite>();
    const rewrites: Rewrite[] = [];
    for (const record of records) {
      const gitdirFile = toMountPath(join(record, "gitdir"));
      const mount = mounts.find(
        (m) => m.readonly === true && m.hostPath === gitdirFile,
      );
      if (mount !== undefined) {
        const { gitdir, all } = rewritesFor(
          record,
          mount.sandboxPath,
          Option.contains(ownAdminDir, record)
            ? workspace.sandboxRepoDir
            : undefined,
        );
        shownInstead.set(gitdirFile, gitdir);
        rewrites.push(...all);
      }
    }
    return { shownInstead, rewrites };
  });

/**
 * `mounts` with the read-only mount of each worktree record's `gitdir`
 * showing a copy that names the worktree's path in the sandbox, plus the dir
 * of stand-in `.git` files. The copies are in `tempDir`, `undefined` when
 * nothing needed one.
 */
const pointRecordsIntoSandbox = (
  mounts: readonly GitMount[],
  workspace: Workspace,
) =>
  Effect.gen(function* () {
    const { shownInstead, rewrites } = yield* rewritesOf(mounts, workspace);
    if (rewrites.length === 0) {
      return { mounts: [...mounts], tempDir: undefined };
    }
    const tempDir = yield* writeRewrites(rewrites);
    const inTemp = (file: string): string =>
      toMountPath(join(tempDir, ...file.split("/")));
    const redirected: GitMount[] = mounts.map((m) => {
      const rewrite =
        m.readonly === true ? shownInstead.get(m.hostPath) : undefined;
      return rewrite === undefined
        ? m
        : { ...m, hostPath: inTemp(rewrite.file) };
    });
    const standIns = rewrites.some((r) => r.file.startsWith("worktrees/"))
      ? [
          {
            hostPath: inTemp("worktrees"),
            sandboxPath: OTHER_WORKTREES_SANDBOX_DIR,
            readonly: true,
          },
        ]
      : [];
    return { mounts: [...redirected, ...standIns], tempDir };
  });

/**
 * The mounts a bind-mount sandbox from `provider` starts with:
 * `gitMountsAtStart`'s, and for any but a native provider, each worktree
 * record's `gitdir` shown as a copy that names the worktree's path in the
 * sandbox. Remove `tempDir`, which holds the copies, once the sandbox has
 * closed (see {@link removingOnClose}).
 */
export const sandboxGitMountsAtStart = (
  provider: SandboxProvider,
  mounts: readonly GitMount[],
  workspace: Workspace,
): Effect.Effect<
  { readonly mounts: GitMount[]; readonly tempDir: string | undefined },
  WorktreeError
> =>
  gitMountsAtStart(
    mounts,
    workspace.worktreeOrRepoPath,
    workspace.hostRepoDir,
  ).pipe(
    Effect.flatMap((atStart) =>
      isNativeSandboxProvider(provider)
        ? Effect.succeed({ mounts: atStart, tempDir: undefined })
        : pointRecordsIntoSandbox(atStart, workspace),
    ),
  );

/** `run` once `promise` settles, then settles as `promise` did. */
const thenAlways = <A>(
  promise: Promise<A>,
  run: () => Promise<void>,
): Promise<A> =>
  promise
    .catch(() => undefined)
    .then(run)
    .then(() => promise);

/**
 * The sandbox `created` resolves to, whose `close()` then also removes
 * `tempDir`; `tempDir` is removed at once if `created` rejects.
 */
export const removingOnClose = <H extends { close: () => Promise<void> }>(
  created: Promise<H>,
  tempDir: string | undefined,
): Promise<H> => {
  if (tempDir === undefined) {
    return created;
  }
  // A temp dir that can't be removed is left behind; nothing depends on it.
  const remove = (): Promise<void> =>
    rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  const wrapped = created.then((handle) => {
    const close = handle.close.bind(handle);
    handle.close = () => thenAlways(close(), remove);
    return handle;
  });
  return wrapped.catch(remove).then(() => wrapped);
};
