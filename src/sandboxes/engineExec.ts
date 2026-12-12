/**
 * @internal The `exec` of `docker()` and `podman()`: one `<engine> exec` per
 * command, cancellable by a signal.
 */

import { spawn } from "node:child_process";
import type { BindMountSandboxHandle, ExecResult } from "../SandboxProvider.js";
import { abortableInSandbox } from "./abortableExec.js";
import {
  collectEngineExec,
  shellArgsReportingExit,
} from "./engineExitStatus.js";
import { endStdin } from "./stdinPipe.js";

type ExecOptions = Parameters<BindMountSandboxHandle["exec"]>[1];

/** The container an `exec` runs in, and how much output it keeps. */
interface EngineContainer {
  readonly engine: "docker" | "podman";
  readonly containerName: string;
  /** `BoundedTail`'s default when undefined. */
  readonly maxOutputTailChars: number | undefined;
}

/** Runs one `<engine> exec`, with `env` added to the command's env. */
const runEngineExec = async (
  { engine, containerName, maxOutputTailChars }: EngineContainer,
  command: string,
  opts: Omit<NonNullable<ExecOptions>, "signal"> & {
    readonly env?: Readonly<Record<string, string>>;
  },
): Promise<ExecResult> => {
  const args = ["exec"];
  // Elevate by running as root through the engine, not a `sudo` prefix: the
  // image needs no sudo binary, and the whole command (`a && b`, not just
  // `a`) runs as root.
  if (opts.sudo === true) {
    args.push("--user", "0:0");
  }
  if (opts.stdin !== undefined) {
    args.push("-i");
  }
  if (opts.cwd !== undefined && opts.cwd !== "") {
    args.push("-w", opts.cwd);
  }
  for (const [name, value] of Object.entries(opts.env ?? {})) {
    args.push("-e", `${name}=${value}`);
  }
  args.push(containerName, ...shellArgsReportingExit(command));

  return new Promise((resolve, reject) => {
    const { stdin } = opts;
    // Two literal `stdio` tuples, so the types know stdout and stderr are
    // always piped.
    const proc =
      stdin === undefined
        ? spawn(engine, args, { stdio: ["ignore", "pipe", "pipe"] })
        : spawn(engine, args, { stdio: ["pipe", "pipe", "pipe"] });

    const fail = (error: Error): void => {
      reject(new Error(`${engine} exec failed: ${error.message}`));
    };
    proc.on("error", fail);
    if (stdin !== undefined && proc.stdin !== null) {
      endStdin(proc.stdin, stdin, fail);
    }

    collectEngineExec(
      proc,
      { onLine: opts.onLine, maxOutputTailChars },
      resolve,
    );
  });
};

/**
 * The handle's `exec` for one container. A `signal` cancels the command and
 * every process it started in the container (see `abortableInSandbox`).
 */
export const engineExec =
  (container: EngineContainer) =>
  async (command: string, opts?: ExecOptions): Promise<ExecResult> =>
    abortableInSandbox(command, opts ?? {}, {
      start: async (marked, env) =>
        runEngineExec(container, marked, { ...opts, env }),
      run: async (script, { sudo }) =>
        runEngineExec(container, script, { sudo }),
    });
