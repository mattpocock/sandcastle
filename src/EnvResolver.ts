import { constants } from "node:fs";
import type { Stats } from "node:fs";
import { lstat, open } from "node:fs/promises";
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

/** `lstat`, or null when nothing is there. */
const lstatOrNull = async (path: string): Promise<Stats | null> =>
  lstat(path).catch((error: unknown) => {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  });

const sameFile = (a: Stats, b: Stats): boolean =>
  a.dev === b.dev && a.ino === b.ino;

// 0 where the OS has neither flag (Windows, where lstat still sees links).
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
const NON_BLOCKING = constants.O_NONBLOCK ?? 0;

/**
 * The text of `<repoDir>/.sandcastle/.env`, or null when there is none.
 * Anything there must be a regular file with one link, in a `.sandcastle`
 * that is a dir, not a symlink. It is opened without following a symlink,
 * and the file opened, and the dir, must be the ones checked before.
 */
const readEnvFile = async (
  repoDir: string,
  filePath: string,
): Promise<string | null> => {
  const dirPath = join(repoDir, ".sandcastle");
  const dirBefore = await lstatOrNull(dirPath);
  if (dirBefore === null) {
    return null;
  }
  if (!dirBefore.isDirectory()) {
    throw notPlain(filePath, ".sandcastle is not a plain directory");
  }
  const before = await lstatOrNull(filePath);
  if (before === null) {
    return null;
  }
  if (before.isSymbolicLink()) {
    throw notPlain(filePath, "it is a symlink");
  }
  if (!before.isFile()) {
    throw notPlain(filePath, "it is not a regular file");
  }
  if (before.nlink !== 1) {
    throw notPlain(filePath, "it has more than one hard link");
  }
  const handle = await open(
    filePath,
    constants.O_RDONLY | NO_FOLLOW | NON_BLOCKING,
  ).catch((error: unknown) => {
    // A symlink (ELOOP) or nothing (ENOENT) there now: it was swapped.
    throw isMissing(error) || hasCode(error, "ELOOP")
      ? notPlain(filePath, "it changed as it was opened")
      : error;
  });
  try {
    const opened = await handle.stat();
    const dirAfter = await lstatOrNull(dirPath);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      !sameFile(opened, before) ||
      dirAfter === null ||
      !dirAfter.isDirectory() ||
      !sameFile(dirAfter, dirBefore)
    ) {
      throw notPlain(filePath, "it changed as it was opened");
    }
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
};

/** The `KEY=value` pairs of `.sandcastle/.env`, none when there is no file. */
const parseEnvFile = (
  repoDir: string,
): Effect.Effect<Record<string, string>, ConfigDirError> =>
  Effect.gen(function* () {
    const filePath = join(repoDir, ".sandcastle", ".env");
    const content = yield* Effect.tryPromise({
      try: async () => readEnvFile(repoDir, filePath),
      catch: (error) =>
        error instanceof ConfigDirError
          ? error
          : new ConfigDirError({
              message: `Couldn't read ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
            }),
    });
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
