/**
 * @internal One `seatbelt()` exec: `sh -c command` under `sandbox-exec` in
 * its own process group, watched in case this process dies, and cancellable
 * with a signal.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  SANDBOX_EXEC,
  collectOutput,
  sandboxExecArgs,
} from "../seatbeltSandbox.js";
import type { SandboxSetup } from "../seatbeltSandbox.js";
import type { BindMountSandboxHandle, ExecResult } from "../SandboxProvider.js";
import { abortable } from "./abortableExec.js";
import type { StartedCommand } from "./abortableExec.js";

type ExecOptions = Parameters<BindMountSandboxHandle["exec"]>[1];

/** SIGKILLs every process in `proc`'s process group. Synchronous, for shutdown. */
const killGroup = (proc: ChildProcess): void => {
  if (proc.pid === undefined) {
    return;
  }
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {
    // The group is already gone.
  }
};

/**
 * A host shell, outside the sandbox, holding the read end of a pipe from
 * this Node process. If the pipe ends without `exit` (this process died,
 * however it died: nothing in it runs on SIGKILL), it SIGKILLs process
 * group `$1`.
 */
const WATCHDOG = 'read -r reply || kill -9 -- "-$1" 2>/dev/null';

/**
 * Starts the watchdog for one exec's process group. Detached, so it leads
 * its own session: whatever kills this process's group or terminal can't
 * take it too, and the sandbox can't signal it. Returns how to stand it down
 * once the exec has ended and its group is killed.
 */
const startWatchdog = (pgid: number): (() => void) => {
  const watchdog = spawn("/bin/sh", ["-c", WATCHDOG, "sh", String(pgid)], {
    detached: true,
    stdio: ["pipe", "ignore", "ignore"],
  });
  watchdog.on("error", () => undefined);
  watchdog.stdin.on("error", () => undefined);
  return () => {
    watchdog.stdin.end("exit\n");
  };
};

/**
 * Starts `sh -c command` under `sandbox-exec`; its result settles when it
 * exits. The child leads its own process group: Seatbelt has no PID
 * namespace, so the group is how everything it started gets killed: when it
 * exits, on abort, on close, and, through a watchdog, when this Node process
 * is hard-killed.
 */
const startInSeatbelt = (
  command: string,
  opts: ExecOptions & { readonly cwd: string },
  sandbox: {
    setup: SandboxSetup;
    live: LiveExecs;
    maxTailChars: number;
  },
): StartedCommand<ExecResult> => {
  const { setup, live, maxTailChars } = sandbox;
  const proc = spawn(SANDBOX_EXEC, sandboxExecArgs(setup.policy, command), {
    cwd: opts.cwd,
    env: setup.env,
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  // Started in the same tick as the exec, so there's no moment when a hard
  // kill of this process would leave the group unwatched.
  const standDown =
    proc.pid === undefined ? (): void => undefined : startWatchdog(proc.pid);
  live.add(proc);
  // Like a fresh bwrap per exec: nothing it started outlives it.
  proc.on("exit", () => {
    killGroup(proc);
    standDown();
  });
  const output = collectOutput(proc, opts.onLine, maxTailChars);
  proc.stdin.on("error", () => undefined);
  proc.stdin.end(opts.stdin ?? "");
  const wait = async (): Promise<ExecResult> => {
    try {
      await once(proc, "close");
      return { ...output(), exitCode: proc.exitCode ?? 1 };
    } finally {
      live.delete(proc);
    }
  };
  return {
    result: wait(),
    kill: async () => {
      killGroup(proc);
    },
  };
};

/**
 * Runs `sh -c command` under `sandbox-exec` and resolves when it exits. An
 * abort of `opts.signal` kills its process group and rejects with its reason.
 */
export const runInSeatbelt = async (
  command: string,
  opts: ExecOptions & { readonly cwd: string },
  sandbox: {
    setup: SandboxSetup;
    live: LiveExecs;
    maxTailChars: number;
  },
): Promise<ExecResult> =>
  abortable(opts.signal, () => startInSeatbelt(command, opts, sandbox));

/** The execs of one sandbox that are still running. */
export type LiveExecs = Set<ChildProcess>;

/** SIGKILLs every running exec's process group. Synchronous, for shutdown. */
export const killAll = (live: LiveExecs): void => {
  for (const proc of live) {
    killGroup(proc);
  }
};

/** Kills every running exec's process group and waits for each to close. */
export const killAndWait = async (live: LiveExecs): Promise<void> => {
  const exits = [...live].map(async (proc) => once(proc, "close"));
  killAll(live);
  await Promise.allSettled(exits);
};
