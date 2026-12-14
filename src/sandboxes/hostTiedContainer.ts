/**
 * @internal How `docker()` and `podman()` start a container that can't
 * outlive the host process that started it, even when that process is
 * SIGKILLed and none of its cleanup runs.
 *
 * The container runs attached (`<engine> run -i --rm`, not `-d`), and the
 * host holds the write end of its stdin. PID 1 is a small `sh` script that
 * reads that stdin and exits on EOF. When the host process dies, however it
 * dies, the OS closes the pipe; the CLI passes the EOF on, or dies too and
 * the engine closes the stdin of a container whose one attached client is
 * gone (`StdinOnce`). PID 1 exits, the kernel kills every other process in
 * the container, and `--rm` has the engine remove it. Nothing on the host has
 * to run.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { on, once } from "node:events";
import { Socket } from "node:net";
import type { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { engineEnv } from "../engineEnv.js";

type Engine = "docker" | "podman";

/** What PID 1 prints on stderr once it is watching its stdin. */
const READY = "sandcastle-container-ready";

/**
 * PID 1. It starts its arguments (the image's own entrypoint and command, if
 * any) in the background, then waits for EOF on the stdin the host holds.
 * A background job's stdin is /dev/null, so the watcher reads a copy (fd 3).
 * `docker stop`'s SIGTERM ends it too, rather than waiting out the grace
 * period.
 */
const INIT_SCRIPT = [
  "exec 3<&0",
  'if [ "$#" -gt 0 ]; then "$@" 3<&- & fi',
  "while read -r _; do :; done <&3 3<&- &",
  "watcher=$!",
  "trap 'exit 0' TERM",
  `echo ${READY} >&2`,
  'wait "$watcher"',
].join("\n");

/** A container started by {@link runHostTiedContainer}. */
export interface HostTiedContainer {
  /**
   * Closes the container's stdin, so PID 1 exits and the engine removes the
   * container. Resolves true once the CLI has exited (it waits for the
   * removal), or false if it hasn't after `timeoutMs`.
   */
  readonly release: (timeoutMs: number) => Promise<boolean>;
}

export interface HostTiedRun {
  readonly engine: Engine;
  readonly containerName: string;
  /** The container's env. Values reach the CLI through its env, not argv. */
  readonly env: Record<string, string>;
  /** Sandcastle's own `run` flags (mounts, user…), after the env's. */
  readonly flags: readonly string[];
  /** The user's extra flags, last before the image. */
  readonly runArgs: readonly string[];
  readonly imageName: string;
  /** What PID 1 starts alongside its watch, such as the image's entrypoint. */
  readonly command: readonly string[];
}

/** The `<engine> run` arguments, starting with `run`, for these env flags. */
const runArgv = (run: HostTiedRun, envFlags: readonly string[]): string[] => [
  "run",
  "-i",
  "--rm",
  // A signal the CLI gets (Ctrl+C on Windows) isn't passed on to PID 1.
  "--sig-proxy=false",
  "--name",
  run.containerName,
  ...envFlags,
  ...run.flags,
  "--entrypoint",
  "sh",
  ...run.runArgs,
  run.imageName,
  "-c",
  INIT_SCRIPT,
  "sh",
  ...run.command,
];

/** Lets the host exit with `stream` open: a pipe to a child is a socket. */
const unrefPipe = (stream: unknown): void => {
  if (stream instanceof Socket) {
    stream.unref();
  }
};

/**
 * Reads the CLI's stderr until PID 1 says it is ready, or the stream ends.
 * Returns what it read, and whether PID 1 got there.
 */
const readStartup = async (
  stderr: Readable,
): Promise<{ readonly ready: boolean; readonly text: string }> => {
  let text = "";
  for await (const [chunk] of on(stderr, "data", { close: ["end", "close"] })) {
    text += String(chunk);
    if (text.split("\n").includes(READY)) {
      return { ready: true, text };
    }
  }
  return { ready: false, text };
};

/** Why the CLI exited before PID 1 was ready. */
const startupFailure = async (
  cli: ChildProcess,
  closed: Promise<unknown>,
  stderr: string,
): Promise<string> =>
  closed.then(
    () => stderr.trim() || `exited ${String(cli.exitCode)}`,
    (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  );

/** {@link HostTiedContainer.release} for a CLI that is holding a container. */
const releaser =
  (cli: ChildProcess, closed: Promise<unknown>) =>
  async (timeoutMs: number): Promise<boolean> => {
    cli.stdin?.end();
    const stopTimer = new AbortController();
    const done = await Promise.race([
      closed.then(
        () => true,
        () => true,
      ),
      sleep(timeoutMs, false, { signal: stopTimer.signal }).catch(() => false),
    ]);
    stopTimer.abort();
    return done;
  };

/**
 * Starts the container and resolves once PID 1 is watching its stdin.
 * Rejects with the CLI's stderr when it exits first.
 */
export const runHostTiedContainer = async (
  run: HostTiedRun,
): Promise<HostTiedContainer> => {
  const { flags: envFlags, childEnv } = engineEnv(run.env);
  const cli = spawn(run.engine, runArgv(run, envFlags), {
    stdio: ["pipe", "ignore", "pipe"],
    // Its own process group on POSIX, so a Ctrl+C meant for the host doesn't
    // end the CLI, and with it the container, under the host's feet. The
    // host's shutdown hook removes the container on SIGINT itself.
    detached: process.platform !== "win32",
    windowsHide: true,
    env: childEnv,
  });
  // Once the container is gone, closing its stdin may fail; that's fine.
  cli.stdin.on("error", () => undefined);
  // Rejects on a spawn error, such as a missing CLI.
  const closed = once(cli, "close");
  closed.catch(() => undefined);

  const startup = await readStartup(cli.stderr);
  if (!startup.ready) {
    const reason = await startupFailure(cli, closed, startup.text);
    throw new Error(`${run.engine} run failed: ${reason}`);
  }
  // Keep draining, so the image's own output never blocks the CLI.
  cli.stderr.resume();
  // The CLI lives as long as the container: it mustn't keep the host's event
  // loop alive, as `docker run -d` never did.
  cli.unref();
  unrefPipe(cli.stdin);
  unrefPipe(cli.stderr);
  return { release: releaser(cli, closed) };
};
