/**
 * A native sandbox's shutdown teardown (src/shutdownRegistry.ts). On
 * SIGINT/SIGTERM nothing calls `close()`, and the registry exits as soon as
 * its teardowns return, so the private dirs are removed synchronously: async
 * removal would never finish. Each does what its provider's `close()` does.
 */

/* oxlint-disable node/no-sync -- a shutdown teardown is synchronous (allowlisted in scripts/lint-ratchet-config.ts). */

import { readFileSync, renameSync, rmSync } from "node:fs";
import type { SandboxProcess } from "./bwrapProcess.js";
import {
  isGone,
  killSandboxProcess,
  nextPollMs,
  procChildrenFile,
  procStatFile,
  startTimeOf,
} from "./bwrapProcess.js";
import { movedRoot } from "./seatbeltPrivateDirs.js";
import { registerShutdown } from "./shutdownRegistry.js";

/** How long a shutdown waits for a killed sandbox's processes to go. */
const SHUTDOWN_WAIT_MS = 1000;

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

/**
 * Finds the sandbox's PID 1 where bwrap hasn't reported it yet: it's the
 * outer bwrap's only child.
 */
const findSandboxPid = (sandbox: SandboxProcess): void => {
  const outer = sandbox.proc.pid;
  if (sandbox.sandboxPid !== undefined || outer === undefined) {
    return;
  }
  const [child] = (readProc(procChildrenFile(outer)) ?? "").split(" ");
  if (child !== undefined && child !== "") {
    sandbox.sandboxPid = Number(child);
    sandbox.sandboxStart = startTimeOf(readStat(sandbox.sandboxPid));
  }
};

/**
 * Whether the sandbox's processes are gone, waiting until `deadline` for
 * them. With no PID 1 found, only if the outer bwrap had already exited: a
 * running one may have started a sandbox just after the look.
 */
const goneBy = (
  sandbox: SandboxProcess,
  outerEnded: boolean,
  deadline: number,
): boolean => {
  if (sandbox.sandboxPid === undefined) {
    return outerEnded;
  }
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  let wait: number | undefined;
  while (!isGone(sandbox, readStat(sandbox.sandboxPid))) {
    if (performance.now() >= deadline) {
      return false;
    }
    wait = nextPollMs(wait);
    Atomics.wait(sleeper, 0, 0, wait);
  }
  return true;
};

/**
 * Registers `bwrap()`'s teardown, for when the process is interrupted or
 * exits before the sandbox is closed: kills every sandbox in `live`, waits
 * for their processes to go, then removes the private dirs under `root`. If
 * a process is still there after a second, the dirs stay.
 *
 * @returns An idempotent function that unregisters the teardown.
 */
export const registerBwrapShutdown = (
  live: ReadonlySet<SandboxProcess>,
  root: string,
): (() => void) =>
  registerShutdown(() => {
    const killed = [...live].map((sandbox) => {
      findSandboxPid(sandbox);
      const outerEnded =
        sandbox.proc.exitCode !== null || sandbox.proc.signalCode !== null;
      killSandboxProcess(sandbox, readStat(sandbox.sandboxPid));
      return { sandbox, outerEnded };
    });
    const deadline = performance.now() + SHUTDOWN_WAIT_MS;
    const gone = killed.map(({ sandbox, outerEnded }) =>
      goneBy(sandbox, outerEnded, deadline),
    );
    if (gone.every(Boolean)) {
      bestEffort(() => {
        rmSync(root, { recursive: true, force: true });
      });
    }
  });
