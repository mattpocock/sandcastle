import { close, constants, fstat, lstat, open, readFile } from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { ConfigDirError } from "./errors.js";

const ESCAPES: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  "\\": "\\",
};

/** Strips matching quotes; double-quoted values also expand \n, \r, \t, \\. */
const unquote = (value: string): string => {
  const isDoubleQuoted =
    value.length >= 2 && value.startsWith('"') && value.at(-1) === '"';
  const isSingleQuoted =
    value.length >= 2 && value.startsWith("'") && value.at(-1) === "'";
  if (isSingleQuoted) {
    return value.slice(1, -1);
  }
  if (!isDoubleQuoted) {
    return value;
  }
  return value
    .slice(1, -1)
    .replaceAll(/\\(?<escape>[nrt\\])/gu, (_, ch: string) => ESCAPES[ch] ?? ch);
};

/** One `KEY=value` line as a pair, or undefined for blanks and comments. */
const parseEnvLine = (line: string): [string, string] | undefined => {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return undefined;
  }
  const eqIndex = trimmed.indexOf("=");
  if (eqIndex === -1) {
    return undefined;
  }
  const key = trimmed.slice(0, eqIndex).trim();
  return [key, unquote(trimmed.slice(eqIndex + 1).trim())];
};

/** The error for a `.sandcastle/.env` that isn't a plain file. */
const notPlain = (filePath: string, why: string): ConfigDirError =>
  new ConfigDirError({
    message:
      `${filePath} must be a plain file, but ${why}. ` +
      "Make it a regular file with no other hard links, " +
      "in a .sandcastle directory that is not a symlink.",
  });

const hasCode = (error: unknown, code: string): boolean =>
  error instanceof Error && "code" in error && error.code === code;

const isMissing = (error: unknown): boolean =>
  hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR");

/** Any other fs failure, as the error a run reports. */
const readFailed = (filePath: string, error: unknown): ConfigDirError =>
  new ConfigDirError({
    message: `Couldn't read ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
  });

/** A node fs call as an Effect, its error mapped by `onError`. */
const fsCall = <A>(
  call: (done: (error: Error | null, value: A) => void) => void,
  onError: (error: Error) => ConfigDirError,
): Effect.Effect<A, ConfigDirError> =>
  Effect.async((resume) => {
    call((error, value) => {
      resume(
        error === null ? Effect.succeed(value) : Effect.fail(onError(error)),
      );
    });
  });

/** `lstat`, or null when nothing is there. */
const lstatOrNull = (
  path: string,
  filePath: string,
): Effect.Effect<Stats | null, ConfigDirError> =>
  fsCall<Stats | null>(
    (done) => {
      lstat(path, (error, stats) => {
        if (error !== null && isMissing(error)) {
          done(null, null);
          return;
        }
        done(error, stats);
      });
    },
    (error) => readFailed(filePath, error),
  );

const sameFile = (a: Stats, b: Stats): boolean =>
  a.dev === b.dev && a.ino === b.ino;

// Each is 0 where the OS lacks it (Windows, where lstat still sees links).
// The flags are distinct bits, so their sum is their union.
const OPEN_FLAGS =
  constants.O_RDONLY +
  (constants.O_NOFOLLOW ?? 0) +
  (constants.O_NONBLOCK ?? 0);

/** Why the file at `before` isn't plain, or undefined when it is. */
const notPlainBecause = (before: Stats): string | undefined => {
  if (before.isSymbolicLink()) {
    return "it is a symlink";
  }
  if (!before.isFile()) {
    return "it is not a regular file";
  }
  return before.nlink === 1 ? undefined : "it has more than one hard link";
};

/** The file and its dir as `lstat` saw them before the open. */
interface Checked {
  readonly filePath: string;
  readonly dirPath: string;
  readonly before: Stats;
  readonly dirBefore: Stats;
}

/**
 * The text of the file, opened without following a symlink, if it is still
 * the one checked, and still in the dir checked.
 */
const readSame = (checked: Checked): Effect.Effect<string, ConfigDirError> => {
  const { filePath, dirPath, before, dirBefore } = checked;
  const failed = (error: Error): ConfigDirError => readFailed(filePath, error);
  return Effect.acquireUseRelease(
    fsCall<number>(
      (done) => {
        open(filePath, OPEN_FLAGS, done);
      },
      // A symlink (ELOOP) or nothing (ENOENT) there now: it was swapped.
      (error) =>
        isMissing(error) || hasCode(error, "ELOOP")
          ? notPlain(filePath, "it changed as it was opened")
          : failed(error),
    ),
    (fd) =>
      Effect.gen(function* () {
        const opened = yield* fsCall<Stats>((done) => {
          fstat(fd, done);
        }, failed);
        const dirAfter = yield* lstatOrNull(dirPath, filePath);
        const unchanged =
          opened.isFile() &&
          opened.nlink === 1 &&
          sameFile(opened, before) &&
          dirAfter?.isDirectory() === true &&
          sameFile(dirAfter, dirBefore);
        if (!unchanged) {
          return yield* notPlain(filePath, "it changed as it was opened");
        }
        return yield* fsCall<string>((done) => {
          readFile(fd, "utf8", done);
        }, failed);
      }),
    (fd) =>
      fsCall<undefined>((done) => {
        close(fd, (error) => {
          done(error, undefined);
        });
      }, failed).pipe(Effect.ignore),
  );
};

/**
 * The text of `<repoDir>/.sandcastle/.env`, or null when there is none.
 * Anything there must be a regular file with one link, in a `.sandcastle`
 * that is a dir, not a symlink. It is opened without following a symlink,
 * and the file opened, and the dir, must be the ones checked before.
 */
const readEnvFile = (
  repoDir: string,
  filePath: string,
): Effect.Effect<string | null, ConfigDirError> =>
  Effect.gen(function* () {
    const dirPath = join(repoDir, ".sandcastle");
    const dirBefore = yield* lstatOrNull(dirPath, filePath);
    if (dirBefore === null) {
      return null;
    }
    if (!dirBefore.isDirectory()) {
      return yield* notPlain(filePath, ".sandcastle is not a plain directory");
    }
    const before = yield* lstatOrNull(filePath, filePath);
    if (before === null) {
      return null;
    }
    const why = notPlainBecause(before);
    if (why !== undefined) {
      return yield* notPlain(filePath, why);
    }
    return yield* readSame({ filePath, dirPath, before, dirBefore });
  });

/** The `KEY=value` pairs of `.sandcastle/.env`, none when there is no file. */
const parseEnvFile = (
  repoDir: string,
): Effect.Effect<Record<string, string>, ConfigDirError> =>
  Effect.gen(function* () {
    const filePath = join(repoDir, ".sandcastle", ".env");
    const content = yield* readEnvFile(repoDir, filePath);
    if (content === null) {
      return {};
    }
    const entries = content
      .split("\n")
      .map((line) => parseEnvLine(line))
      .filter((entry) => entry !== undefined);
    return Object.fromEntries(entries);
  });

/**
 * Resolve all env vars from .env files with process.env fallback.
 *
 * Precedence: .sandcastle/.env > process.env
 * Only keys declared in .sandcastle/.env are resolved from process.env.
 * Repo root .env is not part of the resolution chain.
 * Fails when .sandcastle/.env isn't a plain file (see readEnvFile).
 */
export const resolveEnv = (
  repoDir: string,
): Effect.Effect<Record<string, string>, ConfigDirError> =>
  Effect.gen(function* () {
    const sandcastleEnv = yield* parseEnvFile(repoDir);

    const result: Record<string, string> = {};
    for (const [key, fileValue] of Object.entries(sandcastleEnv)) {
      const value = fileValue || (process.env[key] ?? "");
      if (value) {
        result[key] = value;
      }
    }

    return result;
  });
