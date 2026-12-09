/**
 * Detached commands for the bridge. A command runs in the background with
 * its output going to files, so it outlives the request that started it.
 * The events route tails its stdout from a byte offset, so a client whose
 * connection drops reconnects where it left off.
 */

import type { Files } from "@cloudflare/sandbox";

/** Where each command's files live: in, out, err, pid, wrapper, exit. */
const EXEC_ROOT = "/tmp/sandcastle-bridge";

/** The sandbox user's uid:gid, and root's. */
export const SANDBOX_USER = "1000:1000";
const ROOT_USER = "0:0";

/** The sandbox user's home. */
export const SANDBOX_HOME = "/home/agent";

/** How often an idle event stream says it is still alive. */
const HEARTBEAT_MS = 15_000;

/**
 * Runs `$2` with `sh -c` in its own session, so a kill reaches its children,
 * with stdin from `$1/in` (or /dev/null). The session leader records its PID
 * and the wrapper its own; the wrapper records the exit code last.
 */
const RUN_SCRIPT = `dir=$1; cmd=$2
echo "$$" >"$dir/wrapper"
input=/dev/null; [ -f "$dir/in" ] && input="$dir/in"
trap : TERM INT HUP
setsid sh -c 'echo "$$" >"$1/pid"; exec sh -c "$2"' sandcastle-exec "$dir" "$cmd" <"$input" >"$dir/out" 2>"$dir/err"
echo "$?" >"$dir/exit.tmp" && mv "$dir/exit.tmp" "$dir/exit"`;

/**
 * Prints `$1/out` from byte offset `$2` as it grows. Exits 0 once the
 * command has exited and every byte is printed, or 3 if the wrapper died
 * without recording an exit code (the command was lost).
 */
const TAIL_SCRIPT = `dir=$1; off=$2
while :; do
  done=; [ -e "$dir/exit" ] && done=1
  size=$(wc -c <"$dir/out" 2>/dev/null) || size=0
  size=$((size + 0))
  if [ "$size" -gt "$off" ]; then
    tail -c "+$((off + 1))" "$dir/out" | head -c "$((size - off))"
    off=$size
  fi
  [ -n "$done" ] && exit 0
  if [ -e "$dir/wrapper" ] && ! kill -0 "$(cat "$dir/wrapper")" 2>/dev/null && [ ! -e "$dir/exit" ]; then exit 3; fi
  sleep 0.1
done`;

/** Prints each of the given exec dirs whose command is still running. */
const RUNNING_SCRIPT = `for d in "$@"; do
  [ -e "$d/exit" ] && continue
  [ -e "$d/wrapper" ] && kill -0 "$(cat "$d/wrapper")" 2>/dev/null && echo "$d"
done
exit 0`;

/** What starting a command needs. */
export interface ExecRequest {
  readonly command: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly root: boolean;
  readonly stdin: string | undefined;
}

/** The directory of an exec id. */
export const execDir = (execId: string): string => `${EXEC_ROOT}/${execId}`;

/** The env every command gets under the provider's, by user. */
const baseEnv = (root: boolean): Record<string, string> =>
  root
    ? { HOME: "/root", USER: "root", LOGNAME: "root" }
    : { HOME: SANDBOX_HOME, USER: "agent", LOGNAME: "agent" };

/** Start a command in the background and return its exec id. */
export const startExec = async (
  container: Container,
  files: Files,
  request: ExecRequest,
): Promise<string> => {
  const execId = crypto.randomUUID();
  const dir = execDir(execId);
  await files.mkdir(dir, { recursive: true, user: SANDBOX_USER });
  if (request.stdin !== undefined) {
    await files.writeFile(`${dir}/in`, request.stdin, { user: SANDBOX_USER });
  }
  await container.exec(
    ["/bin/sh", "-c", RUN_SCRIPT, "sandcastle-run", dir, request.command],
    {
      cwd: request.cwd,
      env: { ...baseEnv(request.root), ...request.env },
      user: request.root ? ROOT_USER : SANDBOX_USER,
      stdout: "ignore",
      stderr: "ignore",
    },
  );
  return execId;
};

/** Run a short command to completion and return its stdout and exit code. */
export const runToEnd = async (
  container: Container,
  argv: string[],
): Promise<{ stdout: string; exitCode: number }> => {
  const process = await container.exec(argv, { stderr: "ignore" });
  const output = await process.output();
  return {
    stdout: new TextDecoder().decode(output.stdout),
    exitCode: output.exitCode,
  };
};

/** Send SIGTERM to a command's whole session. */
export const killExec = async (
  container: Container,
  execId: string,
): Promise<boolean> => {
  const { exitCode } = await runToEnd(container, [
    "/bin/sh",
    "-c",
    'kill -s TERM -- "-$(cat "$1/pid")"',
    "sandcastle-kill",
    execDir(execId),
  ]);
  return exitCode === 0;
};

/** The exec dirs, of those given, whose command is still running. */
export const runningExecs = async (
  container: Container,
  dirs: string[],
): Promise<string[]> => {
  if (dirs.length === 0) return [];
  const { stdout } = await runToEnd(container, [
    "/bin/sh",
    "-c",
    RUNNING_SCRIPT,
    "sandcastle-running",
    ...dirs,
  ]);
  return stdout.split("\n").filter((line) => line !== "");
};

const encoder = new TextEncoder();

/** Base64 of bytes, in slices small enough to spread into an argument list. */
const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x80_00) {
    binary += String.fromCodePoint(...bytes.subarray(start, start + 0x80_00));
  }
  return btoa(binary);
};

/** One NDJSON frame of the events stream. */
const frame = (value: Record<string, unknown>): Uint8Array =>
  encoder.encode(`${JSON.stringify(value)}\n`);

/** The last frame: the exit code and stderr's tail, or `lost`. */
const lastFrame = async (
  container: Container,
  dir: string,
  ended: { readonly tailExit: number; readonly stderrTail: number },
): Promise<Uint8Array> => {
  if (ended.tailExit !== 0) return frame({ type: "lost" });
  const { stdout } = await runToEnd(container, [
    "/bin/sh",
    "-c",
    'cat "$1/exit"; tail -c "$2" "$1/err" 2>/dev/null',
    "sandcastle-exit",
    dir,
    String(ended.stderrTail),
  ]);
  const newline = stdout.indexOf("\n");
  return frame({
    type: "exit",
    exitCode: Math.trunc(Number(stdout.slice(0, newline))),
    stderr: stdout.slice(newline + 1),
  });
};

type ReadResult = ReadableStreamReadResult<Uint8Array>;

/** Resolve with the read, or with `"heartbeat"` after HEARTBEAT_MS. */
const readOrHeartbeat = async (
  read: Promise<ReadResult>,
): Promise<ReadResult | "heartbeat"> => {
  const abort = new AbortController();
  const heartbeat = scheduler.wait(HEARTBEAT_MS, { signal: abort.signal }).then(
    () => "heartbeat" as const,
    // Aborted once the read wins; the race has settled by then.
    () => "heartbeat" as const,
  );
  try {
    return await Promise.race([read, heartbeat]);
  } finally {
    abort.abort();
  }
};

/** What the events stream needs. */
export interface EventsRequest {
  readonly execId: string;
  readonly offset: number;
  readonly stderrTail: number;
}

/**
 * The events of a command as NDJSON: `{type:"stdout", offset, data}` for each
 * chunk of stdout (`data` base64, `offset` the byte offset after it),
 * `{type:"heartbeat"}` while idle, then `{type:"exit", exitCode, stderr}` or
 * `{type:"lost"}`.
 */
export const execEvents = async (
  container: Container,
  request: EventsRequest,
): Promise<ReadableStream<Uint8Array>> => {
  const dir = execDir(request.execId);
  const tail = await container.exec(
    [
      "/bin/sh",
      "-c",
      TAIL_SCRIPT,
      "sandcastle-tail",
      dir,
      String(request.offset),
    ],
    { stderr: "ignore" },
  );
  const reader = (tail.stdout ?? new ReadableStream()).getReader();
  let { offset } = request;
  let pending: Promise<ReadResult> | undefined;
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      pending ??= reader.read();
      const result = await readOrHeartbeat(pending);
      if (result === "heartbeat") {
        controller.enqueue(frame({ type: "heartbeat" }));
        return;
      }
      pending = undefined;
      if (result.done) {
        const exit = await tail.exitCode;
        controller.enqueue(
          await lastFrame(container, dir, {
            tailExit: exit,
            stderrTail: request.stderrTail,
          }),
        );
        controller.close();
        return;
      }
      offset += result.value.byteLength;
      const data = toBase64(result.value);
      controller.enqueue(frame({ type: "stdout", offset, data }));
    },
    cancel: () => {
      tail.kill();
    },
  });
};
