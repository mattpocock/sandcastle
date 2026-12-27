/**
 * The node fs calls `protectGitMounts.ts` and `gitMountsAtStart.ts` make, as
 * Effects that never fail: any error becomes `None`, as missing git metadata
 * is skipped there.
 */

import type { Stats } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs";
import { Effect, Option } from "effect";
import { hostRealpath } from "./hostRealpath.js";

/** A node fs call as an Effect; any error becomes `None`. */
const attempt = <A>(
  call: (done: (error: Error | null, value: A) => void) => void,
): Effect.Effect<Option.Option<A>> =>
  Effect.async((resume) => {
    call((error, value) => {
      resume(
        Effect.succeed(error === null ? Option.some(value) : Option.none()),
      );
    });
  });

/** `realpath`, as {@link hostRealpath} resolves it. */
export const realPath = (p: string) =>
  attempt<string>((done) => {
    hostRealpath(p, done);
  });

/** A UTF-8 file's text. */
export const readText = (p: string) =>
  attempt<string>((done) => {
    readFile(p, "utf8", done);
  });

/** `lstat`: a symlink is not followed. */
export const statOf = (p: string) =>
  attempt<Stats>((done) => {
    lstat(p, done);
  });

/** `mkdir -p`. */
export const ensureDir = (p: string) =>
  attempt<string | undefined>((done) => {
    mkdir(p, { recursive: true }, done);
  });

/** A dir's entry names. */
export const listDir = (p: string) =>
  attempt<string[]>((done) => {
    readdir(p, done);
  });

/**
 * Creates `p` holding `contents` (empty by default) if nothing is there.
 * Anything already there, a symlink included, is left as it is (`wx`
 * neither follows nor truncates).
 */
export const ensureFile = (p: string, contents = "") =>
  attempt<undefined>((done) => {
    writeFile(p, contents, { flag: "wx" }, (error) => {
      done(error, undefined);
    });
  });

/**
 * Creates an empty file at `p`, readable and writable by its owner only, if
 * nothing is there (`wx`, as {@link ensureFile}).
 */
export const ensurePrivateFile = (p: string) =>
  attempt<undefined>((done) => {
    writeFile(p, "", { flag: "wx", mode: 0o600 }, (error) => {
      done(error, undefined);
    });
  });

/**
 * Replaces `p` with a new file holding `contents`, by writing a fresh file
 * beside it and renaming it over `p`, so a symlink at `p` is replaced, not
 * followed.
 */
export const replaceFile = (p: string, contents: string) =>
  attempt<undefined>((done) => {
    const temp = `${p}.${randomUUID()}.tmp`;
    writeFile(temp, contents, { flag: "wx" }, (writeError) => {
      if (writeError !== null) {
        done(writeError, undefined);
        return;
      }
      rename(temp, p, (renameError) => {
        if (renameError === null) {
          done(null, undefined);
          return;
        }
        unlink(temp, () => {
          done(renameError, undefined);
        });
      });
    });
  });
