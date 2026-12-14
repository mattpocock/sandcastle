/**
 * @internal The host-side watcher that removes a `docker()` or `podman()`
 * container when the Node process that started it dies, however it dies:
 * SIGKILL and the OOM killer included, when none of the process's own
 * cleanup runs.
 *
 * It is a tiny process of its own, started before `<engine> run`, detached
 * in its own session (so a Ctrl+C or a process-group kill aimed at Node
 * doesn't reach it), with its stdin a pipe from Node. When Node dies, the OS
 * closes the pipe; the watcher reads EOF, runs `<engine> rm -f <name>` and
 * exits. On POSIX it is `sh`; on Windows, which has no `sh`, it is Node
 * itself (`process.execPath`), which is always there.
 *
 * It reads lines on its stdin:
 *
 * - `wait <pid>`: a `run` CLI that may yet create the container. On EOF, the
 *   watcher waits for it to exit (up to a minute) before it removes, so a
 *   container created after Node died is removed too.
 * - `ran`: that CLI has exited.
 * - `released`: the sandbox closed; exit without removing anything.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { Socket } from "node:net";
import { once } from "node:events";
import { engineEnv } from "../engineEnv.js";

/** POSIX `sh` script; `"$@"` is the removal command. */
const SH_WATCHER = [
  "pid=",
  "while read -r word arg; do",
  '  case "$word" in',
  "    released) exit 0 ;;",
  "    wait) pid=$arg ;;",
  "    ran) pid= ;;",
  "  esac",
  "done",
  'if [ -n "$pid" ]; then',
  "  i=0",
  '  while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 300 ]; do sleep 0.2; i=$((i + 1)); done',
  "fi",
  'exec "$@" >/dev/null 2>&1',
].join("\n");

/** The same watcher for Node (`node -e`); `process.argv.slice(1)` is the removal command. */
const NODE_WATCHER = `
const { spawnSync } = require("node:child_process");
const [command, ...args] = process.argv.slice(1);
let pid = 0;
let rest = "";
const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
const remove = () => {
  const until = Date.now() + 60000;
  const go = () => {
    if (pid !== 0 && alive(pid) && Date.now() < until) { setTimeout(go, 200); return; }
    spawnSync(command, args, { stdio: "ignore", windowsHide: true });
    process.exit(0);
  };
  go();
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  rest += chunk;
  const lines = rest.split("\\n");
  rest = lines.pop();
  for (const line of lines.map((l) => l.trim())) {
    if (line === "released") process.exit(0);
    if (line.startsWith("wait ")) pid = Number(line.slice(5)) || 0;
    if (line === "ran") pid = 0;
  }
});
process.stdin.on("end", remove);
process.stdin.on("error", remove);
`;

/** How the watcher runs on `platform`: `sh` on POSIX, Node on Windows. */
export const watcherCommand = (
  platform: NodeJS.Platform,
  removal: readonly string[],
): { readonly file: string; readonly args: readonly string[] } =>
  platform === "win32"
    ? { file: process.execPath, args: ["-e", NODE_WATCHER, ...removal] }
    : { file: "sh", args: ["-c", SH_WATCHER, "sh", ...removal] };

/** A running watcher, from {@link startContainerWatcher}. */
export interface ContainerWatcher {
  /** Tells the watcher a `run` CLI may create the container: wait for it before removing. */
  readonly running: (pid: number | undefined) => void;
  /** Tells the watcher that CLI has exited. */
  readonly ran: () => void;
  /** Closes the pipe now, so the watcher runs the removal and exits. */
  readonly removeNow: () => void;
  /** Tells the watcher to exit without removing: the sandbox has closed. */
  readonly release: () => void;
}

/** Lets the host exit with `stream` open: a pipe to a child is a socket. */
const unrefPipe = (stream: unknown): void => {
  if (stream instanceof Socket) {
    stream.unref();
  }
};

/** Writes a line to the watcher, if it is still listening. */
const tell = (watcher: ChildProcess, line: string, end = false): void => {
  const { stdin } = watcher;
  if (stdin === null || stdin.destroyed || stdin.writableEnded) {
    return;
  }
  if (end) {
    stdin.end(`${line}\n`);
  } else {
    stdin.write(`${line}\n`);
  }
};

/**
 * Starts the watcher for one container, which runs `removal` (such as
 * `docker rm -f <name>`) once this process dies, unless told it was
 * released first. It never keeps this process's event loop alive.
 */
export const startContainerWatcher = (
  removal: readonly string[],
  platform: NodeJS.Platform = process.platform,
): ContainerWatcher => {
  const { file, args } = watcherCommand(platform, removal);
  const watcher = spawn(file, args, {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
  });
  // A watcher that failed to start, or has gone, can't be told anything.
  watcher.on("error", () => undefined);
  watcher.stdin.on("error", () => undefined);
  watcher.unref();
  unrefPipe(watcher.stdin);
  return {
    running: (pid) => {
      if (pid !== undefined) {
        tell(watcher, `wait ${String(pid)}`);
      }
    },
    ran: () => {
      tell(watcher, "ran");
    },
    removeNow: () => {
      watcher.stdin.end();
    },
    release: () => {
      tell(watcher, "released", true);
    },
  };
};

/** A container started by {@link runWatchedContainer}. */
export interface WatchedContainer {
  /** Call once the container is removed: the watcher exits without removing it. */
  readonly release: () => void;
  /** The watcher removes the container now, then exits. */
  readonly removeNow: () => void;
}

/** What {@link runWatchedContainer} runs. */
export interface WatchedRun {
  readonly engine: "docker" | "podman";
  /** The container's name, set up front so the watcher can remove it. */
  readonly name: string;
  /** The sandbox env. Values reach the CLI through its own env, not argv. */
  readonly env: Record<string, string>;
  /** Every argument after `run -d --name <name>`, given the `-e KEY` flags of `env`. */
  readonly args: (envFlags: readonly string[]) => readonly string[];
}

/** How the watcher removes `name`: `--time 0`, as podman()'s PID 1 ignores SIGTERM. */
const removalOf = ({ engine, name }: WatchedRun): readonly string[] =>
  engine === "podman"
    ? ["podman", "rm", "-f", "--time", "0", name]
    : ["docker", "rm", "-f", name];

/**
 * Runs `<engine> run -d --name <name> ...` with a watcher started first, so
 * no container outlives this process, whenever it dies. If `run` fails, the
 * watcher removes whatever it made and this throws `<engine> run failed: ...`.
 */
export const runWatchedContainer = async (
  run: WatchedRun,
): Promise<WatchedContainer> => {
  const watcher = startContainerWatcher(removalOf(run));
  const { flags, childEnv } = engineEnv(run.env);
  const cli = spawn(
    run.engine,
    ["run", "-d", "--name", run.name, ...run.args(flags)],
    {
      env: childEnv,
      stdio: ["ignore", "ignore", "pipe"],
      // Out of this process's group (and, on Windows, its job), so a Ctrl+C
      // or this process's death doesn't cut `run` off halfway: the daemon
      // could still make the container, after the watcher has looked. The
      // watcher waits for this CLI instead.
      detached: true,
      windowsHide: true,
    },
  );
  watcher.running(cli.pid);
  let stderr = "";
  cli.stderr.setEncoding("utf8");
  cli.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  try {
    const closed: unknown[] = await once(cli, "close");
    const code = closed.at(0);
    if (code !== 0) {
      throw new Error(stderr.trim() || `exited with code ${String(code)}`);
    }
  } catch (error) {
    watcher.removeNow();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${run.engine} run failed: ${reason}`, { cause: error });
  }
  watcher.ran();
  return { release: watcher.release, removeNow: watcher.removeNow };
};
