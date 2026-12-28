/**
 * @internal One `bwrap()` exec: a fresh Bubblewrap per command, the sandbox
 * PID it reports, and cancelling it with a signal.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
  INFO_FD,
  collectOutput,
  killSandboxProcess,
  parseChildPid,
} from "../bwrapSandbox.js";
import type { SandboxProcess } from "../bwrapSandbox.js";
import {
  isGone,
  nextPollMs,
  procStatFile,
  startTimeOf,
} from "../v1/native/bwrapProcess.js";
import type { BindMountSandboxHandle, ExecResult } from "../SandboxProvider.js";
import { abortable } from "./abortableExec.js";
import type { StartedCommand } from "./abortableExec.js";

/** What process `pid`'s {@link procStatFile} reads now, if there is one. */
const readStat = async (
  pid: number | undefined,
): Promise<string | undefined> =>
  pid === undefined
    ? undefined
    : readFile(procStatFile(pid), "utf8").catch(() => undefined);

/** SIGKILLs a sandbox, sparing a later process given its PID 1's PID. */
const kill = async (sandbox: SandboxProcess): Promise<void> => {
  killSandboxProcess(sandbox, await readStat(sandbox.sandboxPid));
};

/** Tracks the sandbox PID bwrap reports on the child's {@link INFO_FD} pipe. */
const trackSandboxProcess = (proc: ChildProcess): SandboxProcess => {
  const info = proc.stdio[INFO_FD];
  const tracked: { -readonly [K in keyof SandboxProcess]: SandboxProcess[K] } =
    {
      proc,
      sandboxPid: undefined,
      sandboxStart: undefined,
      reported: Promise.resolve(),
    };
  if (info !== null && info !== undefined) {
    let text = "";
    info.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    const record = async (): Promise<void> => {
      await once(info, "close").catch(() => undefined);
      const pid = parseChildPid(text);
      tracked.sandboxPid = pid;
      tracked.sandboxStart = startTimeOf(await readStat(pid));
    };
    tracked.reported = record();
  }
  return tracked;
};

/** How long an exec or a close waits for a sandbox's processes to go. */
const GONE_WAIT_MS = 5000;

/**
 * Waits until every process of an ended or killed sandbox has gone, which
 * can be a little after the outer bwrap has exited.
 *
 * @returns Whether they have gone: false if one still runs after a while.
 */
const waitUntilGone = async (sandbox: SandboxProcess): Promise<boolean> => {
  await sandbox.reported;
  const deadline = performance.now() + GONE_WAIT_MS;
  const poll = async (wait: number | undefined): Promise<boolean> => {
    if (isGone(sandbox, await readStat(sandbox.sandboxPid))) {
      return true;
    }
    if (performance.now() >= deadline) {
      return false;
    }
    const next = nextPollMs(wait);
    await sleep(next);
    return poll(next);
  };
  return poll(undefined);
};

/**
 * SIGKILLs every sandbox in `live` and waits for their processes to go.
 *
 * @returns Whether they all have.
 */
export const killAndWait = async (
  live: ReadonlySet<SandboxProcess>,
): Promise<boolean> => {
  const running = [...live];
  const exits = running
    .filter(({ proc }) => proc.exitCode === null && proc.signalCode === null)
    .map(async ({ proc }) => once(proc, "close"));
  // Wait for each sandbox's PID 1, so a just-started exec is killed too.
  await Promise.all(running.map(async ({ reported }) => reported));
  await Promise.all(running.map(async (sandbox) => kill(sandbox)));
  await Promise.allSettled(exits);
  const gone = await Promise.all(
    running.map(async (sandbox) => waitUntilGone(sandbox)),
  );
  return gone.every(Boolean);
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
      // Nothing it started outlives it; if something does, close() tries again.
      if (await waitUntilGone(tracked)) {
        live.delete(tracked);
      }
    }
  };
  return {
    result: wait(),
    kill: async () => {
      await tracked.reported;
      await kill(tracked);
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
