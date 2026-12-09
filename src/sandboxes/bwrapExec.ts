/**
 * @internal One `bwrap()` exec: a fresh Bubblewrap per command, the sandbox
 * PID it reports, and cancelling it with a signal.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  INFO_FD,
  collectOutput,
  killSandboxProcess,
  parseChildPid,
} from "../bwrapSandbox.js";
import type { SandboxProcess } from "../bwrapSandbox.js";
import type { BindMountSandboxHandle, ExecResult } from "../SandboxProvider.js";
import { abortable } from "./abortableExec.js";
import type { StartedCommand } from "./abortableExec.js";

/** Tracks the sandbox PID bwrap reports on the child's {@link INFO_FD} pipe. */
const trackSandboxProcess = (proc: ChildProcess): SandboxProcess => {
  const info = proc.stdio[INFO_FD];
  const tracked: { -readonly [K in keyof SandboxProcess]: SandboxProcess[K] } =
    { proc, sandboxPid: undefined, reported: Promise.resolve() };
  if (info !== null && info !== undefined) {
    let text = "";
    info.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    const record = async (): Promise<void> => {
      await once(info, "close").catch(() => undefined);
      tracked.sandboxPid = parseChildPid(text);
    };
    tracked.reported = record();
  }
  return tracked;
};

type ExecOptions = Parameters<BindMountSandboxHandle["exec"]>[1];

/**
 * Starts `sh -c command` in a fresh bwrap; its result settles when it exits.
 * Killing it kills the sandbox's PID 1, which ends every process in its PID
 * namespace, once bwrap has reported it.
 */
const startInBwrap = (
  args: readonly string[],
  opts: ExecOptions,
  sandbox: { live: Set<SandboxProcess>; maxTailChars: number },
): StartedCommand<ExecResult> => {
  const { live, maxTailChars } = sandbox;
  const proc = spawn("bwrap", ["--info-fd", String(INFO_FD), ...args], {
    // fd 3 is INFO_FD; fd 4 is the watcher's WATCH_FD, which is never
    // written and ends only when this process does.
    stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"],
  });
  const tracked = trackSandboxProcess(proc);
  live.add(tracked);
  const output = collectOutput(proc, opts?.onLine, maxTailChars);
  proc.stdin.on("error", () => undefined);
  proc.stdin.end(opts?.stdin ?? "");
  const wait = async (): Promise<ExecResult> => {
    try {
      await once(proc, "close");
      return { ...output(), exitCode: proc.exitCode ?? 1 };
    } finally {
      live.delete(tracked);
    }
  };
  return {
    result: wait(),
    kill: async () => {
      await tracked.reported;
      killSandboxProcess(tracked);
    },
  };
};

/**
 * Runs `sh -c command` in a fresh bwrap and resolves when it exits. An abort
 * of `opts.signal` kills the whole sandbox and rejects with its reason.
 */
export const runInBwrap = async (
  args: readonly string[],
  opts: ExecOptions,
  sandbox: { live: Set<SandboxProcess>; maxTailChars: number },
): Promise<ExecResult> =>
  abortable(opts?.signal, () => startInBwrap(args, opts, sandbox));
