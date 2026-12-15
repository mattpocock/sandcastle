/**
 * @internal The host-side watcher that removes a `docker()` or `podman()`
 * container when the Node process that started it dies, even when none of
 * its own cleanup runs: SIGKILL, the OOM killer, a crash, a closed terminal.
 * A kill of the process's whole cgroup or job (a service stopped with
 * SIGKILL, a killed CI job) takes the watcher with it, so it can't cover
 * that.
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
 *
 * The removal is given 30 s, then killed, so a wedged daemon can't keep the
 * watcher alive.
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
  '"$@" >/dev/null 2>&1 &',
  "rm=$!",
  "i=0",
  'while kill -0 "$rm" 2>/dev/null && [ "$i" -lt 150 ]; do sleep 0.2; i=$((i + 1)); done',
  'kill -9 "$rm" 2>/dev/null',
  "exit 0",
].join("\n");

/** The env var the Node watcher hands the removal its host's NODE_OPTIONS back in. */
const SAVED_NODE_OPTIONS = "SANDCASTLE_WATCHER_NODE_OPTIONS";

/** The same watcher for Node (`node -e`); `process.argv.slice(1)` is the removal command. */
const NODE_WATCHER = `
const { spawnSync } = require("node:child_process");
const [command, ...args] = process.argv.slice(1);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.${SAVED_NODE_OPTIONS};
if (process.env.${SAVED_NODE_OPTIONS}) env.NODE_OPTIONS = process.env.${SAVED_NODE_OPTIONS};
let pid = 0;
let rest = "";
const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
const remove = () => {
  const until = Date.now() + 60000;
  const go = () => {
    if (pid !== 0 && alive(pid) && Date.now() < until) { setTimeout(go, 200); return; }
    spawnSync(command, args, { env, stdio: "ignore", windowsHide: true, timeout: 30000, killSignal: "SIGKILL" });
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

/**
 * The env of the Node watcher: no inherited NODE_OPTIONS (an `--inspect` or
 * `--require` could break it silently; the removal gets them back), and
 * ELECTRON_RUN_AS_NODE, so an Electron host such as VS Code runs it as Node.
 */
const nodeWatcherEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toUpperCase() === "NODE_OPTIONS") {
      env[SAVED_NODE_OPTIONS] = value;
    } else {
      env[key] = value;
    }
  }
  env["ELECTRON_RUN_AS_NODE"] = "1";
  return env;
};

/**
 * Throws if `process.execPath` can't run the Node watcher: on Windows it is
 * the watcher, and a runtime that isn't Node or Electron (Deno, Bun) would
 * leave the container unwatched without a word.
 */
const assertNodeRuntime = (): void => {
  const { versions } = process;
  if ("deno" in versions || "bun" in versions) {
    throw new Error(
      "docker() and podman() need Node on Windows: they run a watcher with process.execPath that removes the container if this process dies.",
    );
  }
};

/** How the watcher runs on `platform`: `sh` on POSIX, Node on Windows. */
export const watcherCommand = (
  platform: NodeJS.Platform,
  removal: readonly string[],
): {
  readonly file: string;
  readonly args: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
} => {
  if (platform !== "win32") {
    return { file: "sh", args: ["-c", SH_WATCHER, "sh", ...removal] };
  }
  assertNodeRuntime();
  return {
    file: process.execPath,
    args: ["-e", NODE_WATCHER, ...removal],
    env: nodeWatcherEnv(),
  };
};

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
 * released first. It never keeps this process's event loop alive. Throws
 * if the watcher can't start.
 */
export const startContainerWatcher = async (
  removal: readonly string[],
  platform: NodeJS.Platform = process.platform,
): Promise<ContainerWatcher> => {
  const { file, args, env } = watcherCommand(platform, removal);
  const watcher = spawn(file, args, {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
    ...(env === undefined ? {} : { env }),
  });
  watcher.stdin.on("error", () => undefined);
  try {
    await once(watcher, "spawn");
  } catch (error) {
    throw new Error(
      `Couldn't start the watcher that removes the container if this process dies (${file}): ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  // A watcher that has gone can't be told anything.
  watcher.on("error", () => undefined);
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
 * no container outlives this process, even if it alone is killed. If `run` fails, the
 * watcher removes whatever it made and this throws `<engine> run failed: ...`.
 */
export const runWatchedContainer = async (
  run: WatchedRun,
): Promise<WatchedContainer> => {
  const watcher = await startContainerWatcher(removalOf(run));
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
