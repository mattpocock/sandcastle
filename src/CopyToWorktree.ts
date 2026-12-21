import { execFile } from "node:child_process";
import type { ChildProcess, ExecFileException } from "node:child_process";
import { cp, mkdir, stat } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { Effect } from "effect";
import {
  CopyToWorktreeError,
  CopyToWorktreeTimeoutError,
  withTimeout,
} from "./errors.js";

const COPY_TO_WORKTREE_TIMEOUT_MS = 60_000;

/**
 * Returns cp flags for copy-on-write support:
 * - macOS (darwin): `-cR` uses APFS clonefile
 * - Other (Linux, etc.): `-R --reflink=auto` uses GNU coreutils reflink
 *
 * Not used on Windows, which has no `cp`: see copyWithNode.
 */
export const getCopyOnWriteFlags = (platform: string): string[] =>
  platform === "darwin" ? ["-cR"] : ["-R", "--reflink=auto"];

/** Create `dir` (and its parents) for the copy of `relativePath`. */
const createDir = (
  dir: string,
  relativePath: string,
): Effect.Effect<void, CopyToWorktreeError> =>
  Effect.tryPromise({
    try: () => mkdir(dir, { recursive: true }),
    catch: (e) => {
      const message = e instanceof Error ? e.message : String(e);
      return new CopyToWorktreeError({
        message: `Failed to copy ${relativePath} to worktree: ${message}`,
        path: relativePath,
        stderr: message,
        exitCode: null,
      });
    },
  });

/** Builds the error for a failed copy of `relativePath`. */
const copyFailed = (
  relativePath: string,
  error: ExecFileException,
  stderr: string,
): CopyToWorktreeError =>
  new CopyToWorktreeError({
    message: `Failed to copy ${relativePath} to worktree: ${stderr || error.message}`,
    path: relativePath,
    stderr: stderr || error.message,
    exitCode: typeof error.code === "number" ? error.code : null,
  });

/**
 * Run `cp` with the copy-on-write flags, falling back to a plain `cp -R`
 * when copy-on-write is not supported. Interrupting the effect kills the
 * running `cp`.
 */
const copyWithCp = (copy: {
  readonly cowFlags: string[];
  readonly cpSrc: string;
  readonly dest: string;
  readonly relativePath: string;
}): Effect.Effect<void, CopyToWorktreeError> =>
  Effect.async((resume) => {
    const { cowFlags, cpSrc, dest, relativePath } = copy;
    // The cp currently running, killed if the copy is interrupted (e.g.
    // by the timeout in copyToWorktree) so it can't keep writing into the
    // worktree.
    let child: ChildProcess;
    // Set once the copy is interrupted. Killing the cp makes its callback
    // fire with an error, which must not start the fallback cp: nothing
    // would kill that one.
    let interrupted = false;
    child = execFile("cp", [...cowFlags, cpSrc, dest], (error) => {
      if (interrupted) {
        return;
      }
      if (!error) {
        resume(Effect.void);
        return;
      }
      // Fall back to a regular copy if copy-on-write is not supported
      child = execFile(
        "cp",
        ["-R", cpSrc, dest],
        (fallbackError, _, stderr) => {
          resume(
            fallbackError
              ? Effect.fail(copyFailed(relativePath, fallbackError, stderr))
              : Effect.void,
          );
        },
      );
    });
    return Effect.sync(() => {
      interrupted = true;
      child.kill("SIGKILL");
    });
  });

/**
 * Copy `src` to `dest` with Node's `fs.cp`, for Windows, which has no `cp`
 * (#876). A directory is merged into an existing `dest`, files there are
 * overwritten, and symlinks are copied as symlinks, as `cp -R` does.
 * Interrupting the effect stops the copy before its next file or directory.
 */
const copyWithNode = (copy: {
  readonly src: string;
  readonly dest: string;
  readonly relativePath: string;
}): Effect.Effect<void, CopyToWorktreeError> =>
  Effect.tryPromise({
    // The signal aborts once the copy is interrupted (e.g. by the timeout in
    // copyToWorktree). fs.cp takes no AbortSignal, so its filter, which it
    // calls for every entry before copying it, stops the walk instead.
    try: (signal) =>
      cp(copy.src, copy.dest, {
        recursive: true,
        force: true,
        verbatimSymlinks: true,
        filter: () => {
          signal.throwIfAborted();
          return true;
        },
      }),
    catch: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      return new CopyToWorktreeError({
        message: `Failed to copy ${copy.relativePath} to worktree: ${message}`,
        path: copy.relativePath,
        stderr: message,
        // No process ran, so there is no exit code.
        exitCode: null,
      });
    },
  });

/**
 * Copy files and directories from the host repo root to the worktree root,
 * using copy-on-write when the filesystem supports it (`cp` on macOS and
 * Linux; Node's `fs.cp` on Windows, which has no `cp`).
 * Each path lands at the same relative path in the worktree: a directory is
 * merged into one that already exists there (e.g. a tracked dir holding
 * ignored files), and missing parent directories are created.
 * Missing paths are silently skipped.
 */
export const copyToWorktree = (
  paths: string[],
  hostRepoDir: string,
  worktreePath: string,
  timeoutMs?: number,
): Effect.Effect<void, CopyToWorktreeTimeoutError | CopyToWorktreeError> => {
  const effectiveTimeout = timeoutMs ?? COPY_TO_WORKTREE_TIMEOUT_MS;
  return Effect.gen(function* () {
    const isWindows = process.platform === "win32";
    const cowFlags = getCopyOnWriteFlags(process.platform);
    for (const relativePath of paths) {
      const src = join(hostRepoDir, relativePath);
      // Missing (or unreadable) paths are skipped.
      const srcStats = yield* Effect.promise(() =>
        stat(src).catch(() => undefined),
      );
      if (srcStats === undefined) {
        continue;
      }
      const dest = join(worktreePath, relativePath);
      const isDirectory = srcStats.isDirectory();
      // For a directory, create dest itself and copy its contents (`src/.`)
      // so an existing dest is merged into rather than nested (`cfg/cfg`).
      // For a file, create its parent dirs so a nested path can land.
      const dirToCreate = isDirectory ? dest : dirname(dest);
      yield* createDir(dirToCreate, relativePath);
      if (isWindows) {
        // fs.cp merges a directory into an existing dest by itself.
        yield* copyWithNode({ src, dest, relativePath });
      } else {
        const cpSrc = isDirectory ? `${src}${sep}.` : src;
        yield* copyWithCp({ cowFlags, cpSrc, dest, relativePath });
      }
    }
  }).pipe(
    withTimeout(
      effectiveTimeout,
      () =>
        new CopyToWorktreeTimeoutError({
          message: `Copying files to worktree timed out after ${effectiveTimeout}ms`,
          timeoutMs: effectiveTimeout,
          paths,
        }),
    ),
  );
};
