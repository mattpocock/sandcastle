/**
 * Bubblewrap sandbox provider — a native sandbox provider for Linux and WSL2.
 *
 * Usage:
 *   import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
 *   await run({ agent: claudeCode("claude-opus-5-5"), sandbox: bwrap() });
 *
 * Each `exec` runs in a fresh Bubblewrap sandbox: the host's system dirs
 * read-only, the worktree and git dirs at their host paths, a private home at
 * `/home/agent` and a private `/tmp`, its own PID namespace, the host network,
 * and only the env vars Sandcastle passes in. No image, no daemon.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import type { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect } from "effect";
import {
  INFO_FD,
  SANDBOX_HOME,
  assertBwrapUsable,
  collectOutput,
  copyCreatingParents,
  bwrapMounts,
  killSandboxProcess,
  makePrivateDirs,
  removePrivateDirs,
  sandboxArgs,
  parseChildPid,
  toHostPath,
  watchedCommand,
} from "../bwrapSandbox.js";
import type {
  IdentityMount,
  MountConfig,
  PrivateDirs,
  SandboxProcess,
} from "../bwrapSandbox.js";
import { createBindMountSandboxProvider } from "../SandboxProvider.js";
import type {
  BindMountCreateOptions,
  BindMountSandboxHandle,
  BindMountSandboxProvider,
  ExecResult,
} from "../SandboxProvider.js";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { markNativeSandboxProvider } from "../nativeSandboxProvider.js";
import { registerNativeSandboxShutdown } from "../nativeSandboxShutdown.js";

/**
 * The options of `bwrap()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-bwrap#bwrapoptions}
 */
export interface BwrapOptions {
  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;
  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
  /** Extra host paths to make visible in the sandbox, each at its own host path. */
  readonly mounts?: readonly MountConfig[];
}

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

/** Runs `sh -c command` in a fresh bwrap and resolves when it exits. */
const runInBwrap = async (
  args: readonly string[],
  opts: ExecOptions,
  sandbox: { live: Set<SandboxProcess>; maxTailChars: number },
): Promise<ExecResult> => {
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
  try {
    await once(proc, "close");
    return { ...output(), exitCode: proc.exitCode ?? 1 };
  } finally {
    live.delete(tracked);
  }
};

/** Runs a file-system Effect on the host's file system. */
const runOnHost = async <A, E>(
  effect: Effect.Effect<A, E, FileSystem.FileSystem>,
): Promise<A> =>
  effect.pipe(Effect.provide(NodeFileSystem.layer), Effect.runPromise);

/** Creates the sandbox's private dirs and the bwrap arguments every exec shares. */
const prepare = async (
  options: BindMountCreateOptions,
  userMounts: readonly IdentityMount[],
): Promise<{ dirs: PrivateDirs; baseArgs: string[] }> =>
  Effect.gen(function* () {
    const dirs = yield* makePrivateDirs;
    const baseArgs = yield* sandboxArgs(options, dirs, userMounts);
    return { dirs, baseArgs };
  }).pipe(runOnHost);

const createHandle = async (
  options: BindMountCreateOptions,
  config: { maxTailChars: number; userMounts: readonly IdentityMount[] },
): Promise<BindMountSandboxHandle> => {
  const { maxTailChars, userMounts } = config;
  const { dirs, baseArgs } = await prepare(options, userMounts);
  const live = new Set<SandboxProcess>();
  const killAll = (): void => {
    for (const sandbox of live) {
      killSandboxProcess(sandbox);
    }
  };
  const unregisterShutdown = registerNativeSandboxShutdown(killAll, dirs);
  let closed = false;
  const hostPathOf = (p: string): string => toHostPath(p, dirs, options.mounts);

  return {
    worktreePath: options.worktreePath,
    exec: async (command, opts) => {
      if (opts?.sudo === true) {
        throw new Error(
          "bwrap() has no root: exec with sudo: true isn't supported in a native sandbox. " +
            "Use docker() for setup that needs root.",
        );
      }
      if (closed) {
        throw new Error("bwrap() sandbox is closed");
      }
      const cwd = opts?.cwd ?? options.worktreePath;
      const args = [...baseArgs, "--chdir", cwd, ...watchedCommand(command)];
      return runInBwrap(args, opts, { live, maxTailChars });
    },
    copyFileIn: async (hostPath, sandboxFile) =>
      copyCreatingParents(hostPath, hostPathOf(sandboxFile)).pipe(runOnHost),
    copyFileOut: async (sandboxFile, hostPath) =>
      copyCreatingParents(hostPathOf(sandboxFile), hostPath).pipe(runOnHost),
    close: async () => {
      closed = true;
      const running = [...live];
      const exits = running.map(async ({ proc }) => once(proc, "close"));
      // Wait for each sandbox's PID 1, so a just-started exec is killed too.
      await Promise.all(running.map(async ({ reported }) => reported));
      killAll();
      await Promise.allSettled(exits);
      unregisterShutdown();
      await removePrivateDirs(dirs).pipe(runOnHost);
    },
  };
};

/**
 * Returns a native sandbox provider that runs each `exec` under Bubblewrap, on Linux and WSL2.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-bwrap#bwrap}
 */
export const bwrap = (options?: BwrapOptions): BindMountSandboxProvider => {
  // Reject a sandboxPath/hostPath mismatch before the preflight, so the
  // config error surfaces on every OS.
  const userMounts = bwrapMounts(options?.mounts ?? []);
  assertBwrapUsable();
  const maxTailChars = options?.maxOutputTailChars ?? MAX_TAIL_CHARS;
  return markNativeSandboxProvider(
    createBindMountSandboxProvider({
      name: "bwrap",
      env: options?.env ?? {},
      sandboxHomedir: SANDBOX_HOME,
      create: async (createOptions) =>
        createHandle(createOptions, { maxTailChars, userMounts }),
    }),
  );
};
