/**
 * Seatbelt sandbox provider — a native sandbox provider for macOS.
 *
 * Usage:
 *   import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
 *   await run({ agent: claudeCode("opus"), sandbox: seatbelt() });
 *
 * Each `exec` runs under the system `sandbox-exec` with a deny-by-default
 * profile: the system toolchain read-only, the worktree and git dirs
 * read/write at their host paths, a private home and temp dir, the host
 * network, and only the env vars Sandcastle passes in. No image, no daemon.
 */

import type { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect } from "effect";
import {
  SANDBOX_HOME,
  assertSeatbeltUsable,
  copyCreatingParents,
  makePrivateDirs,
  providerConfig,
  removePrivateDirs,
  sandboxSetup,
  toHostPath,
} from "../seatbeltSandbox.js";
import type {
  ProviderConfig,
  MountConfig,
  PrivateDirs,
  SandboxSetup,
} from "../seatbeltSandbox.js";
import { createBindMountSandboxProvider } from "../SandboxProvider.js";
import type {
  BindMountCreateOptions,
  BindMountSandboxHandle,
  BindMountSandboxProvider,
} from "../SandboxProvider.js";
import { killAll, killAndWait, runInSeatbelt } from "./seatbeltExec.js";
import type { LiveExecs } from "./seatbeltExec.js";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { markNativeSandboxProvider } from "../nativeSandboxProvider.js";
import { registerNativeSandboxShutdown } from "../nativeSandboxShutdown.js";

/**
 * The options of `seatbelt()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-seatbelt#seatbeltoptions}
 */
export interface SeatbeltOptions {
  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;
  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
  /** Extra host paths to make visible in the sandbox, each at its own host path. */
  readonly mounts?: readonly MountConfig[];
  /** Whether the sandbox shares the host's network (`"host"`, the default) or gets no IP traffic at all (`"none"`). */
  readonly network?: "host" | "none";
  /** Extra Mach services the sandbox may register or look up, a trailing `*` making a prefix. */
  readonly machServices?: {
    readonly register?: readonly string[];
    readonly lookup?: readonly string[];
  };
  /** Whether the sandbox may use FSEvents, which folder watching needs, at the cost of seeing file names outside its readable paths. */
  readonly fsevents?: boolean;
}

/** What every sandbox of one `seatbelt()` provider shares. */
interface HandleConfig extends ProviderConfig {
  readonly maxTailChars: number;
}

/** Runs a file-system Effect on the host's file system. */
const runOnHost = async <A, E>(
  effect: Effect.Effect<A, E, FileSystem.FileSystem>,
): Promise<A> =>
  effect.pipe(Effect.provide(NodeFileSystem.layer), Effect.runPromise);

/** Creates the sandbox's private dirs and the policy and env every exec shares. */
const prepare = async (
  options: BindMountCreateOptions,
  config: HandleConfig,
): Promise<{ dirs: PrivateDirs; setup: SandboxSetup }> =>
  Effect.gen(function* () {
    const dirs = yield* makePrivateDirs;
    const setup = yield* sandboxSetup(options, dirs, config);
    return { dirs, setup };
  }).pipe(runOnHost);

/**
 * Seatbelt can't remap paths: commands inside see the private dirs at their
 * real host paths, so the handle reports those for core to build paths from.
 */
const reportedDirs = (
  dirs: PrivateDirs,
): Pick<BindMountSandboxHandle, "sandboxHomedir" | "sandboxTmpdir"> => ({
  sandboxHomedir: dirs.home,
  sandboxTmpdir: dirs.tmp,
});

const createHandle = async (
  options: BindMountCreateOptions,
  config: HandleConfig,
): Promise<BindMountSandboxHandle> => {
  const { maxTailChars } = config;
  const { dirs, setup } = await prepare(options, config);
  const live: LiveExecs = new Set();
  const unregisterShutdown = registerNativeSandboxShutdown(() => {
    killAll(live);
  }, dirs);
  let closed = false;
  const hostPathOf = (p: string): string => toHostPath(p, dirs, options.mounts);

  return {
    worktreePath: options.worktreePath,
    ...reportedDirs(dirs),
    exec: async (command, opts) => {
      if (opts?.sudo === true) {
        throw new Error(
          "seatbelt() has no root: exec with sudo: true isn't supported in a native sandbox. " +
            "Use docker() for setup that needs root.",
        );
      }
      if (closed) {
        throw new Error("seatbelt() sandbox is closed");
      }
      const cwd = opts?.cwd ?? options.worktreePath;
      return runInSeatbelt(
        command,
        { ...opts, cwd },
        { setup, live, maxTailChars },
      );
    },
    copyFileIn: async (hostPath, sandboxFile) =>
      copyCreatingParents(hostPath, hostPathOf(sandboxFile)).pipe(runOnHost),
    copyFileOut: async (sandboxFile, hostPath) =>
      copyCreatingParents(hostPathOf(sandboxFile), hostPath).pipe(runOnHost),
    close: async () => {
      closed = true;
      await killAndWait(live);
      unregisterShutdown();
      await removePrivateDirs(dirs).pipe(runOnHost);
    },
  };
};

/**
 * Returns a native sandbox provider that runs each `exec` under macOS's `sandbox-exec`, on macOS 14 or later.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-seatbelt#seatbelt}
 */
export const seatbelt = (
  options?: SeatbeltOptions,
): BindMountSandboxProvider => {
  const config = providerConfig(options ?? {});
  assertSeatbeltUsable();
  const maxTailChars = options?.maxOutputTailChars ?? MAX_TAIL_CHARS;
  return markNativeSandboxProvider(
    createBindMountSandboxProvider({
      name: "seatbelt",
      env: options?.env ?? {},
      sandboxHomedir: SANDBOX_HOME,
      create: async (createOptions) =>
        createHandle(createOptions, { ...config, maxTailChars }),
    }),
  );
};
