/**
 * The mounts a bind-mount sandbox starts with, and which of them may vanish.
 *
 * `protectGitControlFiles` guards the git files of every linked worktree of
 * the repo, not just the sandbox's own: they all sit in the shared `.git` the
 * sandbox can write. But another worktree can be removed while this sandbox
 * runs (a sibling run finishing), so the mounts inside its admin dir are
 * optional: a provider skips one whose host path has gone. The sandbox's own
 * admin dir is not optional.
 */

import { join, relative, resolve, isAbsolute } from "node:path";
import { Effect, Option } from "effect";
import { listDir, readText, realPath, statOf } from "./gitMountFs.js";
import { envFileToProtect } from "./protectEnvFile.js";
import { protectGitControlFiles } from "./protectGitMounts.js";
import type { GitMount } from "./protectGitMounts.js";

const GITDIR_LINE = /^gitdir: (?<path>.+)$/u;

const isWithin = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return !rel.startsWith("..") && !isAbsolute(rel);
};

/** The real common dir of the repo or worktree at `dir`, and its own admin dir. */
export const gitDirsOf = (dir: string) =>
  Effect.gen(function* () {
    const dotGit = join(dir, ".git");
    const stat = yield* statOf(dotGit);
    if (Option.isSome(stat) && stat.value.isDirectory()) {
      return { commonDir: yield* realPath(dotGit), ownAdminDir: Option.none() };
    }
    const gitdir = (yield* readText(dotGit)).pipe(
      Option.flatMap((text) =>
        Option.fromNullable(GITDIR_LINE.exec(text.trim())?.groups?.["path"]),
      ),
    );
    const ownAdminDir = Option.isSome(gitdir)
      ? yield* realPath(resolve(dir, gitdir.value))
      : Option.none<string>();
    const commondir = Option.isSome(ownAdminDir)
      ? yield* readText(join(ownAdminDir.value, "commondir"))
      : Option.none<string>();
    const commonDir =
      Option.isSome(ownAdminDir) && Option.isSome(commondir)
        ? yield* realPath(resolve(ownAdminDir.value, commondir.value.trim()))
        : Option.none<string>();
    return { commonDir, ownAdminDir };
  });

/** The real admin dir of each linked worktree but the one at `dir`. */
const otherAdminDirsOf = (dir: string) =>
  Effect.gen(function* () {
    const { commonDir, ownAdminDir } = yield* gitDirsOf(dir);
    if (Option.isNone(commonDir)) {
      return [];
    }
    const worktrees = join(commonDir.value, "worktrees");
    const others: string[] = [];
    for (const name of Option.getOrElse(yield* listDir(worktrees), () => [])) {
      const real = yield* realPath(join(worktrees, name));
      if (Option.isSome(real) && !Option.contains(ownAdminDir, real.value)) {
        others.push(real.value);
      }
    }
    return others;
  });

/**
 * Marks each mount inside another linked worktree's admin dir `optional`:
 * the overlays on its git files, and the anchor on the dir itself. The
 * `worktrees` dir above them stays required, as the sandbox's own needs it.
 */
const markOtherWorktreesOptional = (
  mounts: readonly GitMount[],
  worktreeOrRepoPath: string,
): Effect.Effect<GitMount[]> =>
  Effect.gen(function* () {
    const others = yield* otherAdminDirsOf(worktreeOrRepoPath);
    return mounts.map((m) =>
      others.some((dir) => isWithin(m.hostPath, dir))
        ? { ...m, optional: true }
        : m,
    );
  });

/**
 * `mounts` without each optional one whose host path has gone since it was
 * collected. A provider that starts the sandbox once, like `docker()`, never
 * sees it; `bwrap()`, which starts bwrap again on every exec, skips one that
 * goes later itself.
 */
const withoutVanishedMounts = (mounts: readonly GitMount[]) =>
  Effect.gen(function* () {
    const kept: GitMount[] = [];
    for (const mount of mounts) {
      if (
        mount.optional !== true ||
        Option.isSome(yield* statOf(mount.hostPath))
      ) {
        kept.push(mount);
      }
    }
    return kept;
  });

/**
 * The mounts a bind-mount sandbox starts with: `mounts`, with the git
 * control files and the host repo's `.sandcastle/.env` read-only
 * (`protectGitControlFiles`, `envFileToProtect`), the mounts in other
 * worktrees' admin dirs optional, and each optional one already gone left out.
 */
export const gitMountsAtStart = (
  mounts: readonly GitMount[],
  worktreeOrRepoPath: string,
  hostRepoDir: string,
): Effect.Effect<GitMount[]> =>
  envFileToProtect(mounts, hostRepoDir).pipe(
    Effect.flatMap((envFile) =>
      protectGitControlFiles(mounts, worktreeOrRepoPath, envFile),
    ),
    Effect.flatMap((protectedMounts) =>
      markOtherWorktreesOptional(protectedMounts, worktreeOrRepoPath),
    ),
    Effect.flatMap(withoutVanishedMounts),
  );
