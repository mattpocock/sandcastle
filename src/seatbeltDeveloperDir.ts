/**
 * Finds the developer dir a `seatbelt()` sandbox must be able to read.
 * `/usr/bin/git` and the other `/usr/bin` developer tools are xcrun shims:
 * each loads `libxcrun` and the real tool from the active developer dir,
 * which may sit outside the system read roots (`/Applications/Xcode.app`).
 * Used only by `seatbelt()`'s sandbox setup (src/seatbeltSandbox.ts).
 */

import { execFile } from "node:child_process";
import { Effect, Option } from "effect";

/** Where `xcode-select -s` points: absent on a Mac where it was never run. */
export const XCODE_SELECT_LINK = "/var/db/xcode_select_link";

const XCODE_SELECT = "/usr/bin/xcode-select";
const XCODE_SELECT_TIMEOUT_MS = 5_000;

/** Where the developer dir can be learned from. Each source fails when it has no answer. */
export interface DeveloperDirSources {
  /** `DEVELOPER_DIR` in the sandbox's env, which xcrun honours first. */
  readonly envDeveloperDir: string | undefined;
  /** A path's real path. */
  readonly realPath: (path: string) => Effect.Effect<string, unknown>;
  /** `xcode-select -p`, run on the host. */
  readonly xcodeSelectPrint: Effect.Effect<string, unknown>;
}

/**
 * The developer dir xcrun will use in the sandbox, as a real path: the
 * sandbox's `DEVELOPER_DIR` if set, else the `xcode-select` link, else
 * `xcode-select -p` (which falls back to an installed Xcode.app or the
 * Command Line Tools when the link is missing). None when there isn't one.
 */
export const resolveDeveloperDir = (
  sources: DeveloperDirSources,
): Effect.Effect<Option.Option<string>> => {
  const { envDeveloperDir, realPath, xcodeSelectPrint } = sources;
  const found =
    envDeveloperDir !== undefined && envDeveloperDir !== ""
      ? realPath(envDeveloperDir)
      : realPath(XCODE_SELECT_LINK).pipe(
          Effect.orElse(() => Effect.flatMap(xcodeSelectPrint, realPath)),
        );
  return Effect.option(found);
};

/**
 * The read-only roots a developer dir needs: the dir itself and, when it's
 * an Xcode.app's `Contents/Developer`, the bundle's `Contents/SharedFrameworks`.
 * With no lookup cache, xcrun asks Xcode's `xcodebuild` where a tool is, and
 * `xcodebuild` loads `DVTSystemPrerequisites.framework` from there.
 */
export const developerDirReadRoots = (developerDir: string): string[] => {
  const bundle = /^(.+\.app)\/Contents\/Developer$/u.exec(developerDir);
  return bundle === null
    ? [developerDir]
    : [developerDir, `${bundle[1]}/Contents/SharedFrameworks`];
};

/**
 * Runs `xcode-select -p` on the host, without the host's own
 * `DEVELOPER_DIR` (the sandbox doesn't inherit it), with a timeout. Fails
 * when it exits non-zero or prints nothing.
 */
export const hostXcodeSelectPrint: Effect.Effect<string, Error> = Effect.async(
  (resume) => {
    const { DEVELOPER_DIR: _hostDeveloperDir, ...env } = process.env;
    const child = execFile(
      XCODE_SELECT,
      ["-p"],
      { env, timeout: XCODE_SELECT_TIMEOUT_MS, encoding: "utf8" },
      (error, stdout) => {
        const dir = stdout.trim();
        if (error !== null) {
          resume(Effect.fail(error));
        } else if (dir === "") {
          resume(Effect.fail(new Error("xcode-select -p printed nothing")));
        } else {
          resume(Effect.succeed(dir));
        }
      },
    );
    return Effect.sync(() => {
      child.kill();
    });
  },
);
