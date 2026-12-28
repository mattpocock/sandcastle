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
  checkMachServices,
  sandboxCopies,
  makePrivateDirs,
  removePrivateDirs,
  sandboxSetup,
  seatbeltMounts,
  toHostPath,
} from "../seatbeltSandbox.js";
import type {
  IdentityMount,
  MountConfig,
  PrivateDirs,
  SandboxSetup,
} from "../seatbeltSandbox.js";
import { createBindMountSandboxProvider } from "../SandboxProvider.js";
import { markNativeSandboxProvider } from "../nativeSandboxProvider.js";
import type {
  BindMountCreateOptions,
  BindMountSandboxHandle,
  BindMountSandboxProvider,
} from "../SandboxProvider.js";
import { killAll, killAndWait, runInSeatbelt } from "./seatbeltExec.js";
import type { LiveExecs } from "./seatbeltExec.js";
import { MAX_TAIL_CHARS } from "../v1/util/boundedTail.js";
import { registerNativeSandboxShutdown } from "../nativeSandboxShutdown.js";

/** Options for {@link seatbelt}. */
export interface SeatbeltOptions {
  /** Environment variables injected by this provider. Merged at launch time. */
  readonly env?: Record<string, string>;
  /**
   * Maximum number of characters of streamed `exec` output retained per stream
   * (stdout and stderr) when an `onLine` callback is supplied (default: 64KiB).
   *
   * Output is delivered live to `onLine` regardless; this only bounds the tail
   * returned in `ExecResult`, preventing a long-running agent's output from
   * overflowing V8's max string length and crashing the run.
   */
  readonly maxOutputTailChars?: number;
  /**
   * Extra host paths to make visible in the sandbox (a cache, a sibling
   * checkout, `.beads/`). Each appears at its own host path, so after
   * resolution `sandboxPath` must equal `hostPath`; `seatbelt()` throws
   * otherwise. `readonly` defaults to `false`.
   */
  readonly mounts?: readonly MountConfig[];
  /**
   * Extra Mach services the sandbox may register or look up (by default:
   * none, and a few system services). A trailing `*` makes a prefix; a bare
   * `"*"`, quotes, parens and whitespace throw. Mach IPC only, never files or
   * network. Headless Chromium needs `register: ["org.chromium.*"]`, `lookup:
   * ["org.chromium.Chromium.MachPortRendezvousServer.*"]`.
   */
  readonly machServices?: {
    readonly register?: readonly string[];
    readonly lookup?: readonly string[];
  };
}

/** What every sandbox of one `seatbelt()` provider shares. */
interface HandleConfig {
  readonly maxTailChars: number;
  readonly userMounts: readonly IdentityMount[];
  readonly machServices: SeatbeltOptions["machServices"];
  /** `seatbelt({ env })`'s `DEVELOPER_DIR`, which the user's own code set. */
  readonly developerDir: string | undefined;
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

  const exec: BindMountSandboxHandle["exec"] = async (command, opts) => {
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
  };
  // Copies run inside the sandbox, so they reach only what it can.
  const copies = sandboxCopies(exec, hostPathOf, runOnHost);

  return {
    worktreePath: options.worktreePath,
    ...reportedDirs(dirs),
    exec,
    ...copies,
    close: async () => {
      closed = true;
      await killAndWait(live);
      unregisterShutdown();
      await removePrivateDirs(dirs).pipe(runOnHost);
    },
  };
};

/**
 * Create a Seatbelt sandbox provider (macOS 14 or later).
 *
 * Each `exec` runs under the system `/usr/bin/sandbox-exec` with a
 * deny-by-default profile. The agent runs the host's own toolchain,
 * read-only, and can write only the worktree, the git dirs Sandcastle
 * mounts, a private temp dir (`TMPDIR`, and `CLAUDE_CODE_TMPDIR` unless the
 * env sets it) and a private home (`HOME`). The git
 * control files stay read-only, and the dirs holding them can't be moved
 * aside. It can't signal host processes, but Seatbelt can't fully hide them.
 * The private home is exposed to Sandcastle as `/home/agent`: copies to and
 * from paths under it land in the private dir. Both private dirs are removed
 * on close and on shutdown (SIGINT, SIGTERM, exit), and every process an `exec` started is killed when it exits, on
 * close, on shutdown and when this Node process is hard-killed (a detached
 * host watchdog per `exec` does that). The toolchain comes from the host
 * `PATH`: each `PATH` dir (never the home dir or an ancestor of it) and the
 * install root of each executable symlinked from one. Add other paths with `mounts`. The network is
 * open, including the host's localhost. It has no root: `exec` with
 * `sudo: true` rejects. Allow more Mach services with `machServices`.
 *
 * Checks once per process that Seatbelt is usable, and throws
 * `NativeSandboxUnavailableError` if it isn't: on a non-macOS OS, on macOS
 * older than 14, or when `sandbox-exec` is missing or fails (for instance
 * inside another Seatbelt sandbox). It never falls back to running
 * unsandboxed.
 */
export const seatbelt = (
  options?: SeatbeltOptions,
): BindMountSandboxProvider => {
  // Reject a sandboxPath/hostPath mismatch or a bad Mach service name before
  // the preflight, so the config error surfaces on every OS.
  const userMounts = seatbeltMounts(options?.mounts ?? []);
  const machServices = options?.machServices;
  checkMachServices("seatbelt", machServices ?? {});
  assertSeatbeltUsable();
  const maxTailChars = options?.maxOutputTailChars ?? MAX_TAIL_CHARS;
  return markNativeSandboxProvider(
    createBindMountSandboxProvider({
      name: "seatbelt",
      env: options?.env ?? {},
      sandboxHomedir: SANDBOX_HOME,
      create: async (createOptions) =>
        createHandle(createOptions, {
          maxTailChars,
          userMounts,
          machServices,
          developerDir: options?.env?.["DEVELOPER_DIR"],
        }),
    }),
  );
};
