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
 *
 * `closing` is where `root` goes to be deleted: an empty dir beside it that
 * the profile never lets the sandbox write, whatever else it may write, so
 * nothing is deleted where the sandbox can still write.
 */
export interface PrivateDirs {
  readonly root: string;
  readonly home: string;
  readonly tmp: string;
  readonly bin: string;
  readonly closing: string;
}

/** Where `root` is moved to before it's deleted: see {@link PrivateDirs}. */
export const movedRoot = (dirs: Pick<PrivateDirs, "closing">): string =>
  join(dirs.closing, "private");

/** A new dir under the host temp dir, at its real path: Seatbelt matches those (/private/var/…, not /var/…). */
const makeRealTempDir = (prefix: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.realPath(yield* fs.makeTempDirectory({ prefix }));
  });

/** Deletes `paths`, best-effort. Only for dirs no sandbox has run in. */
const removeUnused = (...paths: string[]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* Effect.all(
      paths.map((p) => fs.remove(p, { recursive: true }).pipe(Effect.ignore)),
    );
  });

/** Fills in a sandbox's new private dirs. */
const populate = (dirs: PrivateDirs) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dirs.home);
    yield* fs.makeDirectory(dirs.tmp);
    yield* fs.makeDirectory(dirs.bin);
    // Apple's mktemp ignores TMPDIR (#1784): the shim points it there.
    const mktemp = join(dirs.bin, "mktemp");
    yield* fs.writeFileString(mktemp, MKTEMP_SHIM);
    yield* fs.chmod(mktemp, 0o755);
  });

/**
 * Creates a sandbox's private dirs under the host temp dir, at their real
 * paths. If a step fails, removes what it made.
 */
export const makePrivateDirs: Effect.Effect<
  PrivateDirs,
  SeatbeltError,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const root = yield* makeRealTempDir("sandcastle-seatbelt-");
  // Made now, so the profile can name it and nothing can take its place.
  const closing = yield* makeRealTempDir("sandcastle-closing-").pipe(
    Effect.tapError(() => removeUnused(root)),
  );
  const dirs = {
    root,
    home: join(root, "home"),
    tmp: join(root, "tmp"),
    bin: join(root, "bin"),
    closing,
  };
  yield* populate(dirs).pipe(
    Effect.tapError(() => removeUnused(root, closing)),
  );
  return dirs;
}).pipe(
  Effect.mapError(
    (e) =>
      new SeatbeltError({
        message: `Couldn't create the seatbelt() sandbox's private dirs: ${e.message}`,
      }),
  ),
);

/**
 * Removes a sandbox's private dirs: moves them to `closing`, then deletes
 * them there. If they can't be moved, they stay: they're never deleted where
 * the sandbox could write.
 */
export const removePrivateDirs = (
  dirs: PrivateDirs,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.rename(dirs.root, movedRoot(dirs)).pipe(Effect.ignore);
    yield* fs.remove(dirs.closing, { recursive: true }).pipe(Effect.ignore);
  });
