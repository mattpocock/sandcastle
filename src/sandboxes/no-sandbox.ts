/**
 * No-sandbox provider — runs the agent directly on the host with no container isolation.
 *
 * Usage:
 *   import { noSandbox } from "sandcastle/sandboxes/no-sandbox";
 *   await interactive({ agent: claudeCode("opus"), sandbox: noSandbox() });
 *
 * Accepted by `run()`, `interactive()`, and `createSandbox()`. Skips
 * container isolation entirely — the agent executes on the host. Does not
 * pass `--dangerously-skip-permissions` to the agent — the user manages
 * permissions themselves.
 */

import { spawn } from "node:child_process";
import type { ChildProcessByStdio, StdioOptions } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type {
  NoSandboxProvider,
  NoSandboxHandle,
  ExecResult,
  InteractiveExecOptions,
} from "../SandboxProvider.js";
import { abortable } from "./abortableExec.js";
import type { StartedCommand } from "./abortableExec.js";
import { BoundedTail, MAX_TAIL_CHARS } from "../boundedTail.js";
import { forEachLine } from "../streamLines.js";
import { watchProcessTree } from "./hostProcessTree.js";
import { endStdin } from "./stdinPipe.js";
import { planWindowsExec, planWindowsSpawn } from "./windowsCommand.js";
import type { SpawnPlan } from "./windowsCommand.js";

/**
 * The options of `noSandbox()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-no-sandbox#nosandboxoptions}
 */
export interface NoSandboxOptions {
  /** Environment variables for the agent, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;
  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
}

type ProcessEnv = Record<string, string | undefined>;

/** A spawn plan for `exec`, with the env the command runs under. */
type ExecPlan = SpawnPlan & { readonly env: ProcessEnv };

interface ExecOptions {
  onLine?: (line: string) => void;
  cwd?: string;
  sudo?: boolean;
  stdin?: string;
  signal?: AbortSignal;
}

/** What a handle's `exec` and `interactiveExec` share. */
interface HostContext {
  readonly worktreePath: string;
  readonly processEnv: ProcessEnv;
  readonly maxOutputTailChars: number;
}

/** A spawned `exec` process: stdout and stderr are always piped. */
type ExecProcess = ChildProcessByStdio<Writable | null, Readable, Readable>;

/**
 * Attaches output listeners to a process whose stdout and stderr emit UTF-8
 * strings; call the result on close for the output.
 */
type OutputCollector = (proc: ExecProcess) => () => {
  stdout: string;
  stderr: string;
};

const planExec = async (
  command: string,
  env: ProcessEnv,
  cwd: string,
): Promise<ExecPlan> =>
  // Windows has no `sh`, and cmd.exe doesn't understand the POSIX
  // quoting in Sandcastle's commands (#940): run simple commands as a
  // direct spawn of their argv, and only the rest through cmd.exe.
  process.platform === "win32"
    ? planWindowsExec(command, env, cwd)
    : {
        file: "sh",
        args: ["-c", command],
        windowsVerbatimArguments: false,
        env,
      };

const spawnExec = (
  plan: ExecPlan,
  cwd: string,
  { pipeStdin, detached }: { pipeStdin: boolean; detached: boolean },
): ExecProcess => {
  const spawnOptions = {
    cwd,
    env: plan.env,
    windowsVerbatimArguments: plan.windowsVerbatimArguments,
    detached,
  };
  // Two literal `stdio` tuples, so the types know stdout and stderr
  // are always piped.
  return pipeStdin
    ? spawn(plan.file, plan.args, {
        ...spawnOptions,
        stdio: ["pipe", "pipe", "pipe"],
      })
    : spawn(plan.file, plan.args, {
        ...spawnOptions,
        stdio: ["ignore", "pipe", "pipe"],
      });
};

/** Streams stdout to `onLine` line by line, keeping only a bounded tail. */
const streamLines =
  (onLine: (line: string) => void, maxTailChars: number): OutputCollector =>
  (proc) => {
    const stdoutTail = new BoundedTail(maxTailChars, "\n");
    const stderrTail = new BoundedTail(maxTailChars, "");
    forEachLine(proc.stdout, (line) => {
      stdoutTail.push(line);
      onLine(line);
    });
    proc.stderr.on("data", (chunk: string) => {
      stderrTail.push(chunk);
    });
    return () => ({
      stdout: stdoutTail.toString(),
      stderr: stderrTail.toString(),
    });
  };

/** Buffers all of stdout and stderr. */
const bufferAll: OutputCollector = (proc) => {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  proc.stdout.on("data", (chunk: string) => {
    stdoutChunks.push(chunk);
  });
  proc.stderr.on("data", (chunk: string) => {
    stderrChunks.push(chunk);
  });
  return () => ({
    stdout: stdoutChunks.join(""),
    stderr: stderrChunks.join(""),
  });
};

const waitForExec = async (
  proc: ExecProcess,
  stdin: string | undefined,
  collect: OutputCollector,
): Promise<ExecResult> =>
  new Promise((resolve, reject) => {
    const fail = (error: Error): void => {
      reject(new Error(`exec failed: ${error.message}`));
    };
    proc.on("error", fail);
    if (stdin !== undefined && proc.stdin !== null) {
      endStdin(proc.stdin, stdin, fail);
    }
    // Decode as UTF-8 streams, so a multi-byte character split across two
    // chunks is joined back up instead of becoming replacement characters.
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    const output = collect(proc);
    proc.on("close", (code: number | null) => {
      resolve({ ...output(), exitCode: code ?? 0 });
    });
  });

/**
 * Spawns the exec. With a signal it gets a process tree to kill: on POSIX
 * the command leads its own process group, so the kill reaches its
 * background children too.
 */
const startExec = (
  plan: ExecPlan & { readonly cwd: string },
  opts: ExecOptions | undefined,
  collect: OutputCollector,
): StartedCommand<ExecResult> => {
  const cancellable = opts?.signal !== undefined;
  const proc = spawnExec(plan, plan.cwd, {
    pipeStdin: opts?.stdin !== undefined,
    detached: cancellable && process.platform !== "win32",
  });
  const tree = cancellable ? watchProcessTree(proc) : undefined;
  return {
    result: waitForExec(proc, opts?.stdin, collect).finally(() =>
      tree?.settled(),
    ),
    kill: async () => tree?.kill(),
  };
};

const runExec = async (
  command: string,
  opts: ExecOptions | undefined,
  context: HostContext,
): Promise<ExecResult> => {
  opts?.signal?.throwIfAborted();
  // sudo is a no-op for no-sandbox — the user is already on the host
  const cwd = opts?.cwd ?? context.worktreePath;
  const plan = await planExec(command, context.processEnv, cwd);
  const collect = opts?.onLine
    ? streamLines(opts.onLine, context.maxOutputTailChars)
    : bufferAll;
  return abortable(opts?.signal, () =>
    startExec({ ...plan, cwd }, opts, collect),
  );
};

const runInteractiveExec = async (
  args: string[],
  opts: InteractiveExecOptions,
  context: HostContext,
): Promise<{ exitCode: number }> => {
  const { processEnv } = context;
  const cwd = opts.cwd ?? context.worktreePath;
  const stdio = [opts.stdin, opts.stdout, opts.stderr] as StdioOptions;
  // On Windows, spawn the resolved program with its argv (escaped for
  // cmd.exe only when it is a `.cmd`/`.bat` npm shim, #940). If it
  // isn't on PATH, fall back to `shell: true` so cmd.exe can try.
  const plan =
    process.platform === "win32"
      ? await planWindowsSpawn(args, processEnv, cwd)
      : undefined;
  return new Promise((resolve, reject) => {
    const [cmd, ...rest] = args;
    if (cmd === undefined) {
      reject(new Error("interactiveExec needs a command to run"));
      return;
    }
    const proc = plan
      ? spawn(plan.file, plan.args, {
          cwd,
          env: processEnv,
          stdio,
          windowsVerbatimArguments: plan.windowsVerbatimArguments,
        })
      : spawn(cmd, rest, {
          cwd,
          env: processEnv,
          stdio,
          shell: process.platform === "win32",
        });

    proc.on("error", (error: Error) => {
      reject(new Error(`exec failed: ${error.message}`));
    });

    proc.on("close", (code: number | null) => {
      resolve({ exitCode: code ?? 0 });
    });
  });
};

/**
 * Returns a no-sandbox provider, which runs the agent directly on the host.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-no-sandbox#nosandbox}
 */
export const noSandbox = (options?: NoSandboxOptions): NoSandboxProvider => ({
  tag: "none",
  name: "no-sandbox",
  env: options?.env ?? {},
  create: async (createOptions): Promise<NoSandboxHandle> => {
    const { worktreePath } = createOptions;
    const context: HostContext = {
      worktreePath,
      processEnv: { ...process.env, ...createOptions.env },
      maxOutputTailChars: options?.maxOutputTailChars ?? MAX_TAIL_CHARS,
    };

    const handle: NoSandboxHandle = {
      worktreePath,
      exec: async (command: string, opts?: ExecOptions): Promise<ExecResult> =>
        runExec(command, opts, context),
      interactiveExec: async (
        args: string[],
        opts: InteractiveExecOptions,
      ): Promise<{ exitCode: number }> =>
        runInteractiveExec(args, opts, context),
      close: async (): Promise<void> => {
        // No-op — no container to tear down
      },
    };

    return handle;
  },
});
