/**
 * The host repo's `.sandcastle/.env`, for a bind-mount sandbox to get
 * read-only. Sandcastle reads that file on the host before each sandbox
 * starts (src/EnvResolver.ts), so a sandbox that could write it, or replace
 * it or the `.sandcastle` dir that holds it, could choose the env of the
 * next one. Under the head strategy the repo itself is mounted writable, so
 * the file is added to the paths `protectGitControlFiles` mounts again,
 * read-only, with `.sandcastle` bound onto itself so it can't be moved
 * aside. The rest of `.sandcastle` (`worktrees/`, `logs/`) stays writable.
 */

import { join, relative, isAbsolute } from "node:path";
import { Effect, Option } from "effect";
import {
  ensureDir,
  ensurePrivateFile,
  realPath,
  statOf,
} from "./gitMountFs.js";
import type { GitMount } from "./protectGitMounts.js";

const isWithin = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return !rel.startsWith("..") && !isAbsolute(rel);
};

/**
 * `[<repo>/.sandcastle/.env]` as a real path, when a writable mount in
 * `mounts` holds it, else `[]`. A missing file is created empty first (and
 * `.sandcastle` with it): a read-only mount needs a file to mount, and an
 * empty `.env` reads as no `.env` at all. Anything there but a regular file
 * is left out: `resolveEnv` has refused it already.
 */
export const envFileToProtect = (
  mounts: readonly GitMount[],
  hostRepoDir: string,
): Effect.Effect<string[]> =>
  Effect.gen(function* () {
    const repo = yield* realPath(hostRepoDir);
    if (Option.isNone(repo)) {
      return [];
    }
    const configDir = join(repo.value, ".sandcastle");
    const envFile = join(configDir, ".env");
    const writableRoots = yield* Effect.all(
      mounts
        .filter((m) => m.readonly !== true)
        .map((m) => realPath(m.hostPath)),
    );
    if (
      !writableRoots.some(
        (root) => Option.isSome(root) && isWithin(envFile, root.value),
      )
    ) {
      return [];
    }
    yield* ensureDir(configDir);
    const dir = yield* statOf(configDir);
    if (Option.isNone(dir) || !dir.value.isDirectory()) {
      return [];
    }
    yield* ensurePrivateFile(envFile);
    const file = yield* statOf(envFile);
    return Option.isSome(file) && file.value.isFile() ? [envFile] : [];
  });
