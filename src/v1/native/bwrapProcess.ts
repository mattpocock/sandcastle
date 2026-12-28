/**
 * The processes behind one `bwrap()` exec, and how to kill all of them. Used
 * by the 0.x `bwrap()` (through src/bwrapSandbox.ts), and its watched command
 * by v1's `bwrap()` too (src/v1/sandboxes/bwrapArgs.ts).
 */

import type { ChildProcess } from "node:child_process";

/** The fd bwrap reports the sandbox's PID 1 on (`--info-fd`). */
export const INFO_FD = 3;

/**
 * One exec's bwrap. `proc` is the outer bwrap; `sandboxPid` is the host PID
 * of the sandbox's PID 1, once bwrap has reported it on {@link INFO_FD}.
 * Killing only the outer bwrap leaves the sandbox running: its PID 1 has its
 * own session and outlives its parent. Killing PID 1 ends every process in
 * the sandbox's PID namespace.
 */
export interface SandboxProcess {
  readonly proc: ChildProcess;
  sandboxPid: number | undefined;
  /** When `sandboxPid` started (see {@link startTimeOf}), to tell it from a later process given the same PID. */
  sandboxStart: string | undefined;
  /** Settles once bwrap has reported the PID, or closed its info fd without one. */
  readonly reported: Promise<void>;
}

/**
 * The fd each sandbox's watcher reads (see {@link watchedCommand}). Its
 * other end is held only by this Node process, so it reads end-of-file
 * exactly when this process dies, however it dies.
 */
export const WATCH_FD = 4;

/**
 * Runs `command` in the sandbox under a watcher: a background shell blocked
 * on {@link WATCH_FD}, which SIGKILLs every process in the sandbox's PID
 * namespace (`kill -1` spares only PID 1, which then exits) once this Node
 * process dies.
 *
 * `--die-with-parent` alone isn't enough: bwrap arms it in the sandbox's PID 1
 * only once setup is done, so a host process SIGKILLed during an exec's first
 * milliseconds leaves the sandbox running. The watcher starts after setup and
 * sees the end-of-file even if the host died first. The command itself runs
 * without the watcher's fd.
 */
export const watchedCommand = (command: string): string[] => [
  "sh",
  "-c",
  `{ read -r _ || :; kill -9 -1; } <&${WATCH_FD} >/dev/null 2>&1 &
exec ${WATCH_FD}<&-
exec sh -c "$1"`,
  "sh",
  command,
];

const CHILD_PID = /"child-pid"\s*:\s*(?<pid>\d+)/u;

/** The `child-pid` in bwrap's `--info-fd` JSON, if it has one. */
export const parseChildPid = (info: string): number | undefined => {
  const pid = CHILD_PID.exec(info)?.groups?.["pid"];
  return pid === undefined ? undefined : Number(pid);
};

/** How soon to look again whether a sandbox's processes have gone: 1 ms, doubling up to 50 ms. */
export const nextPollMs = (ms: number | undefined): number =>
  ms === undefined ? 1 : Math.min(ms * 2, 50);

/** The state of process `pid`, on its one line. */
export const procStatFile = (pid: number): string => `/proc/${pid}/stat`;

/** The PIDs of process `pid`'s children. */
export const procChildrenFile = (pid: number): string =>
  `/proc/${pid}/task/${pid}/children`;

/** The fields of a {@link procStatFile} after the command name, from field 3 (the state). */
const statFields = (stat: string): string[] =>
  stat.slice(stat.lastIndexOf(")") + 2).split(" ");

/** When a process started, from its {@link procStatFile} (field 22). */
export const startTimeOf = (stat: string | undefined): string | undefined =>
  stat === undefined ? undefined : statFields(stat)[19];

/**
 * Whether a sandbox's PID namespace has ended, from what its PID 1's
 * {@link procStatFile} reads now (undefined when there's none). The kernel
 * ends a PID 1 only once every other process in its namespace has gone, so
 * a dead one, even not yet reaped, means they all have. A PID 1 that started
 * at another time is some later process given the same PID.
 */
export const isGone = (
  sandbox: Pick<SandboxProcess, "sandboxStart">,
  stat: string | undefined,
): boolean =>
  stat === undefined ||
  /^[ZX]/u.test(statFields(stat)[0] ?? "") ||
  startTimeOf(stat) !== sandbox.sandboxStart;

/**
 * SIGKILLs the sandbox's PID 1, if reported and `stat`, what its
 * {@link procStatFile} reads now, says it's still that process, and the
 * outer bwrap. Synchronous, for shutdown.
 */
export const killSandboxProcess = (
  sandbox: SandboxProcess,
  stat: string | undefined,
): void => {
  if (sandbox.sandboxPid !== undefined && !isGone(sandbox, stat)) {
    try {
      process.kill(sandbox.sandboxPid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  sandbox.proc.kill("SIGKILL");
};
