/**
 * Cancelling a sandbox command with an `AbortSignal`: what every sandbox
 * provider's `exec` shares when it is given a `signal`.
 */

import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { ExecResult } from "../SandboxProvider.js";

/** A command that has started: its result, and how to kill all it started. */
export interface StartedCommand<T> {
  readonly result: Promise<T>;
  /** Kills the command's whole process tree. */
  readonly kill: () => Promise<void>;
}

const ABORTED = Symbol("aborted");
const SETTLED = Symbol("settled");

/**
 * Runs the command `start` starts, cancelled by `signal`:
 *
 * - an already-aborted signal rejects with its reason and calls nothing;
 * - an abort while it runs calls `kill`, waits for it, then rejects with the
 *   signal's reason, whatever the command does meanwhile;
 * - once the command settles, an abort does nothing, and the listener is gone.
 */
export const abortable = async <T>(
  signal: AbortSignal | undefined,
  start: () => StartedCommand<T>,
): Promise<T> => {
  if (signal === undefined) {
    return start().result;
  }
  signal.throwIfAborted();
  const { result, kill } = start();
  const stopListening = new AbortController();
  const aborted = once(signal, "abort", { signal: stopListening.signal })
    .then((): typeof ABORTED => ABORTED)
    .catch((): typeof SETTLED => SETTLED);
  try {
    const first = await Promise.race([result, aborted]);
    if (first !== ABORTED && first !== SETTLED) {
      return first;
    }
  } finally {
    stopListening.abort();
  }
  // The command's own end no longer matters, failure included.
  result.catch(() => undefined);
  await kill().catch(() => undefined);
  signal.throwIfAborted();
  throw new Error("unreachable: the signal has aborted");
};

/** The env var that marks every process of one cancellable exec. */
const MARKER = "SANDCASTLE_EXEC_ID";

const shellEscape = (s: string): string =>
  `'${s.replaceAll("'", String.raw`'\''`)}'`;

/** The file whose presence stops an exec from starting once it is cancelled. */
const cancelledFile = (id: string): string =>
  `/tmp/.sandcastle-cancelled-${id}`;

/**
 * `command` behind a guard that exits at once when the exec has already been
 * cancelled, for a shell that already carries the marker in its env.
 */
const guarded = (command: string, id: string): string =>
  `[ ! -e ${cancelledFile(id)} ] || exit 137\n${command}`;

/**
 * Kills every process whose env carries the marker. It first creates the
 * cancelled file, so an exec whose shell starts after the scan exits by
 * itself; then it scans `/proc` until no marked process is left, so a child
 * forked mid-scan is caught on the next pass.
 */
const killScript = (id: string): string =>
  [
    `touch ${cancelledFile(id)} 2>/dev/null`,
    "cd /proc || exit 0",
    "n=0",
    'while [ "$n" -lt 50 ]; do',
    "  found=",
    "  for p in [0-9]*; do",
    `    if tr '\\0' '\\n' < "$p/environ" 2>/dev/null | grep -qx '${MARKER}=${id}'; then`,
    '      kill -9 "$p" 2>/dev/null && found=1',
    "    fi",
    "  done",
    '  [ -n "$found" ] || break',
    "  n=$((n + 1))",
    "done",
  ].join("\n");

/** How a provider runs a command in its sandbox, outside any signal. */
export type RunInSandbox = (
  command: string,
  options: { readonly sudo: boolean },
) => Promise<ExecResult>;

/**
 * Runs the kill script as the user the command ran as, and as the other.
 * Reading another user's `/proc/<pid>/environ` takes `CAP_SYS_PTRACE`, which
 * containers drop, so even root sees only its own processes' env: each pass
 * finds the marked processes of its own user.
 */
const killMarked = async (
  run: RunInSandbox,
  id: string,
  ranAsRoot: boolean,
): Promise<void> => {
  const script = killScript(id);
  await Promise.all(
    [ranAsRoot, !ranAsRoot].map(async (sudo) =>
      run(script, { sudo }).catch(() => undefined),
    ),
  );
};

/** How a provider runs one exec, with the env to add to it, and any other command. */
export interface InSandboxRunners {
  /** Runs the exec's command with `env` added to its env. */
  readonly start: (
    command: string,
    env: Readonly<Record<string, string>> | undefined,
  ) => Promise<ExecResult>;
  /** Runs another command in the same sandbox, as root or not. */
  readonly run: RunInSandbox;
}

/**
 * Runs a command in a container or remote sandbox, cancelled by `signal`. The
 * provider can't signal a process group inside the sandbox from the host, so
 * `start` runs the command with an env var marking it and every process it
 * starts, and an abort runs a second command (through `run`) that kills each
 * marked process in the sandbox. A process that clears its own env escapes.
 *
 * A provider that can't add env to one command runs {@link markedCommand}.
 */
export const abortableInSandbox = async (
  command: string,
  { signal, sudo }: { readonly signal?: AbortSignal; readonly sudo?: boolean },
  { start, run }: InSandboxRunners,
): Promise<ExecResult> => {
  if (signal === undefined) {
    return start(command, undefined);
  }
  const id = randomUUID();
  return abortable(signal, () => ({
    result: start(guarded(command, id), { [MARKER]: id }),
    kill: async () => killMarked(run, id, sudo === true),
  }));
};

/**
 * `command` with `env` set on a POSIX `sh` that runs it, for providers whose
 * exec can't take env per command. Unchanged when there is no env.
 */
export const markedCommand = (
  command: string,
  env: Readonly<Record<string, string>> | undefined,
): string => {
  if (env === undefined) {
    return command;
  }
  const assignments = Object.entries(env).map(
    ([name, value]) => `${name}=${shellEscape(value)}`,
  );
  return `env ${assignments.join(" ")} sh -c ${shellEscape(command)}`;
};
