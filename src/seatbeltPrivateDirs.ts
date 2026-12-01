/**
 * A `seatbelt()` sandbox's private dirs (src/sandboxes/seatbelt.ts): its home,
 * its temp dir, and a bin dir that holds the `mktemp` shim. Used only by
 * `seatbelt()`.
 */

import { join } from "node:path";
import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { SeatbeltError } from "./errors.js";
import { MKTEMP_SHIM } from "./seatbeltMktemp.js";

/**
 * The real host dirs behind a sandbox's private home and temp dir, and its
 * private bin dir: read-only to the sandbox, and first on its `PATH`.
 */
export interface PrivateDirs {
  readonly root: string;
  readonly home: string;
  readonly tmp: string;
  readonly bin: string;
}

/** Creates a sandbox's private dirs under the host temp dir, at their real paths. */
export const makePrivateDirs: Effect.Effect<
  PrivateDirs,
  SeatbeltError,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  // Seatbelt matches real paths (/private/var/…, not /var/…).
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectory({ prefix: "sandcastle-seatbelt-" }),
  );
  const dirs = {
    root,
    home: join(root, "home"),
    tmp: join(root, "tmp"),
    bin: join(root, "bin"),
  };
  yield* fs.makeDirectory(dirs.home);
  yield* fs.makeDirectory(dirs.tmp);
  yield* fs.makeDirectory(dirs.bin);
  // Apple's mktemp ignores TMPDIR (#1784): the shim points it there.
  const mktemp = join(dirs.bin, "mktemp");
  yield* fs.writeFileString(mktemp, MKTEMP_SHIM);
  yield* fs.chmod(mktemp, 0o755);
  return dirs;
}).pipe(
  Effect.mapError(
    (e) =>
      new SeatbeltError({
        message: `Couldn't create the seatbelt() sandbox's private dirs: ${e.message}`,
      }),
  ),
);

/** Removes a sandbox's private dirs. */
export const removePrivateDirs = (
  dirs: PrivateDirs,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs
      .remove(dirs.root, { recursive: true })
      .pipe(Effect.orElse(() => Effect.void));
  });
