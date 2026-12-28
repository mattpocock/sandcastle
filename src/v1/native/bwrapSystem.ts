/**
 * The host dirs every Bubblewrap sandbox sees: the system toolchain, DNS, and
 * the host PATH toolchain. Used by v1's `bwrap()` (src/v1/sandboxes/bwrapArgs.ts)
 * and the 0.x `bwrap()` (src/bwrapSandbox.ts).
 */

import { FileSystem } from "@effect/platform";
import { Effect, Option } from "effect";
import type { HostPathToolchain } from "./hostPathToolchain.js";

/** The private home's path inside the sandbox. */
export const SANDBOX_HOME = "/home/agent";

/** Host dirs every sandbox sees read-only: the system toolchain. */
export const SYSTEM_DIRS = [
  "/usr",
  "/etc",
  "/bin",
  "/sbin",
  "/lib",
  "/lib32",
  "/lib64",
  "/libx32",
  "/opt",
];

/**
 * Host dirs that stay hidden even when the host PATH names them: WSL2's
 * Windows drives and interop, so a planted `.exe` can't run.
 */
export const DENIED_ROOTS = ["/mnt", "/run/WSL"];
export const FALLBACK_PATH = "/usr/local/bin:/usr/bin:/bin";

const isWithin = (path: string, root: string): boolean =>
  path === root || path.startsWith(`${root}/`);

/** `--ro-bind` each system dir, or recreate it as a symlink (merged-/usr layouts). */
export const systemDirArgs: Effect.Effect<
  string[],
  never,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const args = yield* Effect.all(
    SYSTEM_DIRS.map((dir) =>
      Effect.gen(function* () {
        const link = yield* Effect.option(fs.readLink(dir));
        if (Option.isSome(link)) {
          return ["--symlink", link.value, dir];
        }
        const exists = yield* fs
          .exists(dir)
          .pipe(Effect.orElseSucceed(() => false));
        return exists ? ["--ro-bind", dir, dir] : [];
      }),
    ),
  );
  return args.flat();
});

/**
 * `/etc/resolv.conf` may point outside the system dirs (WSL2 links it into
 * `/mnt/wsl`). Mount just that file, read-only, so DNS works.
 */
export const resolvConfArgs: Effect.Effect<
  string[],
  never,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const target = yield* Effect.option(fs.realPath("/etc/resolv.conf"));
  return Option.isNone(target) ||
    SYSTEM_DIRS.some((d) => isWithin(target.value, d))
    ? []
    : ["--ro-bind", target.value, target.value];
});

/** The host PATH toolchain: each readable dir `--ro-bind`, each symlinked PATH dir recreated. */
export const toolchainArgs = (toolchain: HostPathToolchain): string[] => [
  ...toolchain.readableDirs.flatMap((dir) => ["--ro-bind", dir, dir]),
  ...toolchain.symlinks.flatMap((link) => [
    "--symlink",
    link.target,
    link.path,
  ]),
];
