/**
 * Finds the developer dir a `seatbelt()` sandbox must be able to read.
 * `/usr/bin/git` and the other `/usr/bin` developer tools are xcrun shims:
 * each loads `libxcrun` and the real tool from the active developer dir,
 * which may sit outside the system read roots (`/Applications/Xcode.app`).
 * Used by `seatbelt()`'s sandbox setup: the 0.x one (src/seatbeltSandbox.ts)
 * and v1's (src/v1/sandboxes/seatbeltDeveloperDir.ts).
 */

import { execFile } from "node:child_process";
import { posix } from "node:path";
import type { FileSystem } from "@effect/platform";
import { Effect, Option } from "effect";

/** Where `xcode-select -s` points: absent on a Mac where it was never run. */
const XCODE_SELECT_LINK = "/var/db/xcode_select_link";

const XCODE_SELECT = "/usr/bin/xcode-select";
const XCODE_SELECT_TIMEOUT_MS = 5000;

/**
 * `xcode-select -p`, run on the host without the host's own `DEVELOPER_DIR`
 * (the sandbox doesn't inherit it), with a timeout. None when it fails or
 * prints nothing: no developer tools, or not macOS.
 */
const hostXcodeSelectPrint: Effect.Effect<Option.Option<string>> = Effect.async(
  (resume) => {
    const { DEVELOPER_DIR: _hostDeveloperDir, ...env } = process.env;
    const child = execFile(
      XCODE_SELECT,
      ["-p"],
      { env, timeout: XCODE_SELECT_TIMEOUT_MS, encoding: "utf8" },
      (error, stdout) => {
        const dir = stdout.trim();
        resume(
          Effect.succeed(
            error === null && dir !== "" ? Option.some(dir) : Option.none(),
          ),
        );
      },
    );
    return Effect.sync(() => {
      child.kill();
    });
  },
);

/**
 * The read-only root a developer dir needs: the dir itself or, when it's an
 * Xcode.app's `Contents/Developer`, the bundle's whole `Contents`. Xcode's
 * shims run its `xcodebuild` to find a tool, and `xcodebuild` loads
 * libraries from the bundle's `Frameworks` and `SharedFrameworks`.
 */
const readRootFor = (developerDir: string): string =>
  /^.+\.app\/Contents\/Developer$/u.test(developerDir)
    ? posix.dirname(developerDir)
    : developerDir;

/**
 * The dir to make readable for the developer dir xcrun will use in the
 * sandbox, as a real path. The developer dir is the sandbox's
 * `DEVELOPER_DIR` if set, else the `xcode-select` link, else what
 * `xcode-select -p` prints (it falls back to an installed Xcode.app or the
 * Command Line Tools when there's no link). None when there isn't one.
 */
export const developerDirReadRoot = (
  fs: FileSystem.FileSystem,
  envDeveloperDir: string | undefined,
): Effect.Effect<Option.Option<string>> => {
  const real = (path: string): Effect.Effect<Option.Option<string>> =>
    Effect.option(fs.realPath(path));
  const fromXcodeSelect = hostXcodeSelectPrint.pipe(
    Effect.flatMap((printed) =>
      Option.isSome(printed) ? real(printed.value) : Effect.succeedNone,
    ),
  );
  const found =
    envDeveloperDir !== undefined && envDeveloperDir !== ""
      ? real(envDeveloperDir)
      : real(XCODE_SELECT_LINK).pipe(
          Effect.flatMap((link) =>
            Option.isSome(link) ? Effect.succeed(link) : fromXcodeSelect,
          ),
        );
  return found.pipe(Effect.map(Option.map(readRootFor)));
};
