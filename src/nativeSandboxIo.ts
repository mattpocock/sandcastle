/**
 * Provider-agnostic helpers for the native sandbox providers (`bwrap()`,
 * `seatbelt()`): collecting a child process's output, and copying a file
 * into or out of the sandbox.
 */

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { dirname } from "node:path";
import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { BoundedTail } from "./v1/util/boundedTail.js";
import type { BindMountSandboxHandle } from "./SandboxProvider.js";
import { CopyError } from "./errors.js";
import { forEachLine } from "./v1/util/streamLines.js";

/** Collects a child's output: streamed line by line with a bounded tail, or whole. */
export const collectOutput = (
  proc: ChildProcessWithoutNullStreams,
  onLine: ((line: string) => void) | undefined,
  maxTailChars: number,
): (() => { stdout: string; stderr: string }) => {
  const streaming = onLine !== undefined;
  const stdout = streaming
    ? new BoundedTail(maxTailChars, "\n")
    : new BoundedTail(Infinity);
  const stderr = new BoundedTail(streaming ? maxTailChars : Infinity);
  if (onLine === undefined) {
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk.toString());
    });
  } else {
    forEachLine(proc.stdout, (line) => {
      stdout.push(line);
      onLine(line);
    });
  }
  proc.stderr.on("data", (chunk: Buffer) => {
    stderr.push(chunk.toString());
  });
  return () => ({ stdout: stdout.toString(), stderr: stderr.toString() });
};

type Exec = BindMountSandboxHandle["exec"];

/** Runs an Effect on the host's file system. */
type OnHost = <A>(
  effect: Effect.Effect<A, CopyError, FileSystem.FileSystem>,
) => Promise<A>;

const shellEscape = (s: string): string =>
  `'${s.replaceAll("'", String.raw`'\''`)}'`;

/** Runs `command` through `exec`, failing with a {@link CopyError} unless it exits 0. */
const runCopy = (
  exec: Exec,
  what: string,
  run: { readonly command: string; readonly stdin?: string },
): Effect.Effect<string, CopyError> =>
  Effect.tryPromise({
    try: () =>
      exec(run.command, run.stdin === undefined ? {} : { stdin: run.stdin }),
    catch: (e) =>
      new CopyError({ message: `Couldn't copy ${what}: ${String(e)}` }),
  }).pipe(
    Effect.filterOrFail(
      (result) => result.exitCode === 0,
      (result) =>
        new CopyError({
          message: `Couldn't copy ${what}: ${result.stderr.trim()}`,
        }),
    ),
    Effect.map((result) => result.stdout),
  );

/**
 * A handle's copies, run inside the sandbox through its own `exec`, so a copy
 * reaches only what the sandbox itself can read or write. `inSandbox` maps
 * the path core gives to the path a command in the sandbox uses.
 */
export const sandboxCopies = (
  exec: Exec,
  inSandbox: (sandboxPath: string) => string,
  onHost: OnHost,
): Pick<BindMountSandboxHandle, "copyFileIn" | "copyFileOut"> => ({
  copyFileIn: (hostPath, sandboxPath) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const what = `${hostPath} to ${sandboxPath}`;
      const content = yield* fs
        .readFile(hostPath)
        .pipe(
          Effect.mapError(
            (e) =>
              new CopyError({ message: `Couldn't copy ${what}: ${e.message}` }),
          ),
        );
      const target = shellEscape(inSandbox(sandboxPath));
      yield* runCopy(exec, what, {
        command: `mkdir -p -- "$(dirname -- ${target})" && base64 -d > ${target}`,
        stdin: Buffer.from(content).toString("base64"),
      });
    }).pipe(onHost),
  copyFileOut: (sandboxPath, hostPath) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const what = `${sandboxPath} to ${hostPath}`;
      const encoded = yield* runCopy(exec, what, {
        command: `base64 < ${shellEscape(inSandbox(sandboxPath))}`,
      });
      yield* fs.makeDirectory(dirname(hostPath), { recursive: true }).pipe(
        Effect.zipRight(fs.writeFile(hostPath, Buffer.from(encoded, "base64"))),
        Effect.mapError(
          (e) =>
            new CopyError({ message: `Couldn't copy ${what}: ${e.message}` }),
        ),
      );
    }).pipe(onHost),
});
