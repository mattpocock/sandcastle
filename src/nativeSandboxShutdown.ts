/**
 * A native sandbox's shutdown teardown (src/v1/util/shutdownRegistry.ts). On
 * SIGINT/SIGTERM nothing calls `close()`, and the registry exits as soon as
 * its teardowns return, so the private dirs are removed synchronously: async
 * removal would never finish. Each does what its provider's `close()` does.
 */

/* oxlint-disable node/no-sync -- a shutdown teardown is synchronous (allowlisted in scripts/lint-ratchet-config.ts). */

import { readFileSync, renameSync, rmSync } from "node:fs";
import type { SandboxProcess } from "./v1/native/bwrapProcess.js";
import {
  isGone,
  nextPollMs,
  procChildrenFile,
  procStatFile,
  startTimeOf,
} from "./v1/native/bwrapProcess.js";
import { movedRoot } from "./seatbeltPrivateDirs.js";
import { registerShutdown } from "./v1/util/shutdownRegistry.js";

/** How long a shutdown waits for a killed sandbox's processes to go. */
const SHUTDOWN_WAIT_MS = 5000;

/** Runs `step`, ignoring its failure: the process is exiting either way. */
const bestEffort = (step: () => void): void => {
  try {
    step();
  } catch {
    // Best-effort.
  }
};

/**
 * Registers `seatbelt()`'s teardown, for when the process is interrupted or
 * exits before the sandbox is closed: `killAll`, then, as `close()` does,
 * moving the private dirs under `dirs.root` to `dirs.closing` and deleting
 * them there, best-effort. If they can't be moved, they stay.
 *
 * @returns An idempotent function that unregisters the teardown.
 */
export const registerNativeSandboxShutdown = (
  killAll: () => void,
  dirs: { readonly root: string; readonly closing: string },
): (() => void) =>
  registerShutdown(() => {
    killAll();
    bestEffort(() => {
      renameSync(dirs.root, movedRoot(dirs));
    });
    bestEffort(() => {
      rmSync(dirs.closing, { recursive: true, force: true });
    });
  });

/** A `/proc` file's text, or undefined when it can't be read. */
const readProc = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

/** What process `pid`'s stat file reads now, if there is one. */
const readStat = (pid: number | undefined): string | undefined =>
  pid === undefined ? undefined : readProc(procStatFile(pid));

/** The state letter in a {@link procStatFile} (`T` stopped, `Z` zombie…). */
const stateOf = (stat: string): string =>
  stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);

/**
 * Polls `check` until it returns a result or `deadline` passes, sleeping
 * the thread between looks: a shutdown teardown is synchronous.
 */
const pollUntil = <A>(
  check: () => A | undefined,
  deadline: number,
): A | undefined => {
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  let wait: number | undefined;
  for (;;) {
    const result = check();
    if (result !== undefined || performance.now() >= deadline) {
      return result;
    }
    wait = nextPollMs(wait);
    Atomics.wait(sleeper, 0, 0, wait);
  }
};

/** A sandbox's PID 1, and when it started, to tell it from a later process given its PID. */
interface SandboxPid {
  readonly pid: number;
  readonly start: string;
}

/**
 * The sandboxes the outer bwrap `outer` has forked, found without its
 * report: stops it (SIGSTOP), so it can neither fork nor reap, then reads
 * its children. While it is stopped each child's PID is pinned, so the start
 * time read is that child's.
 *
 * @returns Its children (none if it never forked), or undefined if that
 * can't be shown: it didn't stop by `deadline`, it exited first (its
 * children are then someone else's), or `/proc` couldn't be read.
 */
const stoppedChildren = (
  outer: number,
  deadline: number,
): SandboxPid[] | undefined => {
  try {
    process.kill(outer, "SIGSTOP");
  } catch {
    return undefined;
  }
  const stopped = pollUntil(() => {
    const stat = readStat(outer);
    if (stat === undefined || /^[ZX]/u.test(stateOf(stat))) {
      return false;
    }
    return /^[Tt]/u.test(stateOf(stat)) ? true : undefined;
  }, deadline);
  if (stopped !== true) {
    return undefined;
  }
  const children = readProc(procChildrenFile(outer));
  if (children === undefined) {
    return undefined;
  }
  const found: SandboxPid[] = [];
  for (const word of children.split(" ")) {
    if (word.trim() === "") {
      continue;
    }
    const pid = Number(word);
    const start = startTimeOf(readStat(pid));
    if (start === undefined) {
      return undefined;
    }
    found.push({ pid, start });
  }
  return found;
};

/**
 * The PID 1 of every sandbox this exec's bwrap may have started, so a
 * shutdown can kill them and know when they've gone.
 *
 * - While the outer bwrap runs: its children, read while it is stopped.
 *   The outer bwrap forks the sandbox before it reports it, and
 *   `--die-with-parent` holds in the sandbox only once its setup is done, so
 *   killing the outer bwrap alone can leave the sandbox running. A stopped
 *   outer bwrap can't reap PID 1 either, so its PID stays PID 1's until
 *   it's killed, even where bwrap has reported it.
 * - Otherwise, the PID 1 bwrap reported, with its start time.
 * - Otherwise (the outer bwrap has exited unreported, so its children are no
 *   longer its own): none, if a reported PID 1 no longer exists.
 *
 * @returns undefined where none of these applies: nothing then shows the
 * sandbox has gone.
 */
const sandboxPids = (
  sandbox: SandboxProcess,
  deadline: number,
): SandboxPid[] | undefined => {
  const { sandboxPid, sandboxStart, proc } = sandbox;
  const outerEnded = proc.exitCode !== null || proc.signalCode !== null;
  if (proc.pid !== undefined && !outerEnded) {
    const children = stoppedChildren(proc.pid, deadline);
    if (children !== undefined) {
      return children;
    }
  }
  if (sandboxPid !== undefined && sandboxStart !== undefined) {
    return [{ pid: sandboxPid, start: sandboxStart }];
  }
  if (sandboxPid !== undefined && readStat(sandboxPid) === undefined) {
    return [];
  }
  return undefined;
};

/** Whether that PID 1 has gone, from what its stat file reads now. */
const hasGone = ({ pid, start }: SandboxPid): boolean =>
  isGone({ sandboxStart: start }, readStat(pid));

/**
 * Registers `bwrap()`'s teardown, for when the process is interrupted or
 * exits before the sandbox is closed: kills every sandbox in `live`, waits
 * for their processes to go, then removes the private dirs under `root`.
 * The dirs stay unless every sandbox is shown to have gone within five
 * seconds: a leaked dir is better than one removed under a running sandbox.
 *
 * @returns An idempotent function that unregisters the teardown.
 */
export const registerBwrapShutdown = (
  live: ReadonlySet<SandboxProcess>,
  root: string,
): (() => void) =>
  registerShutdown(() => {
    // One deadline for every sandbox: a later one may run out of time and keep
    // its dirs, which is safe.
    const deadline = performance.now() + SHUTDOWN_WAIT_MS;
    const found = [...live].map((sandbox) => {
      const pids = sandboxPids(sandbox, deadline);
      for (const sandboxPid of pids ?? []) {
        if (!hasGone(sandboxPid)) {
          bestEffort(() => {
            process.kill(sandboxPid.pid, "SIGKILL");
          });
        }
      }
      // A stopped bwrap dies of SIGKILL too, without running again.
      sandbox.proc.kill("SIGKILL");
      return pids;
    });
    const gone = found.every(
      (pids) =>
        pids !== undefined &&
        pids.every(
          (sandboxPid) =>
            pollUntil(
              () => (hasGone(sandboxPid) ? true : undefined),
              deadline,
            ) === true,
        ),
    );
    if (gone) {
      bestEffort(() => {
        rmSync(root, { recursive: true, force: true });
      });
    }
  });
