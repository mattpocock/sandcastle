/**
 * The pieces of the `seatbelt()` provider (src/sandboxes/seatbelt.ts) that
 * don't run processes: a sandbox's private dirs, the Seatbelt policy and
 * child env for a sandbox, and the in-sandbox to host path mapping. Used only
 * by `seatbelt()`.
 */

import { homedir } from "node:os";
import { join, posix } from "node:path";
import { FileSystem } from "@effect/platform";
import { Config, Effect, Option } from "effect";
import type { BindMountCreateOptions } from "./SandboxProvider.js";
import { hostPathToolchainFromEnv } from "./hostPathToolchain.js";
import { resolveIdentityMounts } from "./identityMounts.js";
import type { IdentityMount, MountConfig } from "./identityMounts.js";
import { developerDirReadRoot } from "./seatbeltDeveloperDir.js";
import { SYSTEM_READ_ROOTS, buildSeatbeltPolicy } from "./seatbeltProfile.js";
import type { SeatbeltPolicy, SeatbeltPolicyInput } from "./seatbeltProfile.js";
import type { PrivateDirs } from "./seatbeltPrivateDirs.js";

/** Checks `seatbelt()`'s `machServices` names, at construction. */
export { checkMachServices } from "./seatbeltProfile.js";
/** The construction check, from its own module (it runs a process, synchronously). */
export { SANDBOX_EXEC, assertSeatbeltUsable } from "./seatbeltPreflight.js";
export type { IdentityMount, MountConfig } from "./identityMounts.js";
/** A sandbox's private dirs, from their own module. */
export { makePrivateDirs, removePrivateDirs } from "./seatbeltPrivateDirs.js";
export type { PrivateDirs } from "./seatbeltPrivateDirs.js";
/** Output collection and file copies, shared by the native sandbox providers. */
export { collectOutput, sandboxCopies } from "./nativeSandboxIo.js";

/**
 * The private home's logical path. Seatbelt can't remap paths, so `HOME` in
 * the sandbox is the private dir's real path; copies to and from paths under
 * this one are translated to it.
 */
export const SANDBOX_HOME = "/home/agent";

const FALLBACK_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

const isWithin = (path: string, root: string): boolean =>
  path === root || path.startsWith(`${root}/`);

/**
 * Checks `seatbelt()`'s `mounts` option: each mount, after resolution, must
 * sit at its own host path. Throws at construction otherwise.
 */
export const seatbeltMounts = (
  mounts: readonly MountConfig[],
): IdentityMount[] => resolveIdentityMounts("seatbelt", mounts, SANDBOX_HOME);

/** What every exec of one sandbox shares: its policy and its env. */
export interface SandboxSetup {
  readonly policy: SeatbeltPolicy;
  readonly env: Record<string, string>;
}

/** A mount at its real host path, or none when the path doesn't exist. */
const realMount = (
  fs: FileSystem.FileSystem,
  mount: { readonly hostPath: string; readonly readonly?: boolean },
): Effect.Effect<Option.Option<IdentityMount>> =>
  Effect.option(fs.realPath(mount.hostPath)).pipe(
    Effect.map(
      Option.map((hostPath) => ({
        hostPath,
        readonly: mount.readonly === true,
      })),
    ),
  );

/** Every exec's env: the user's, between Sandcastle's defaults and its fixed vars. */
const sandboxEnv = (
  userEnv: Record<string, string>,
  dirs: PrivateDirs,
  pathEntries: readonly string[],
): Record<string, string> => ({
  // Claude Code ignores TMPDIR and writes under CLAUDE_CODE_TMPDIR, or
  // /tmp, which the profile denies. The user's own setting wins.
  CLAUDE_CODE_TMPDIR: dirs.tmp,
  // xcrun (behind /usr/bin/git) caches its lookups in the host's per-user
  // temp dir, not TMPDIR, and prints an error on every call when it can't.
  // `xcrun_db` moves the cache file into the private temp dir.
  xcrun_db: join(dirs.tmp, "xcrun_db"),
  ...userEnv,
  // The private bin dir first, for its mktemp shim.
  PATH: [
    dirs.bin,
    ...(pathEntries.length > 0 ? pathEntries : [FALLBACK_PATH]),
  ].join(":"),
  HOME: dirs.home,
  TMPDIR: dirs.tmp,
});

/**
 * The sandbox's `DEVELOPER_DIR`, to make readable, if it is the one the
 * host's own env or `seatbelt({ env })` sets. One from anywhere else, such as
 * `.sandcastle/.env`, which a sandbox on the repo might have written, is
 * never made readable: xcrun is left to fail on it.
 */
const trustedDeveloperDir = (
  env: Record<string, string>,
  providerDeveloperDir: string | undefined,
): Effect.Effect<string | undefined> =>
  Effect.option(Config.string("DEVELOPER_DIR")).pipe(
    Effect.map((hostDeveloperDir) => {
      const dir = env["DEVELOPER_DIR"];
      const trusted = [
        providerDeveloperDir,
        Option.getOrUndefined(hostDeveloperDir),
      ];
      return dir !== undefined && dir !== "" && trusted.includes(dir)
        ? dir
        : undefined;
    }),
  );

/** The policy and env shared by every exec of one sandbox. */
export const sandboxSetup = (
  options: BindMountCreateOptions,
  dirs: PrivateDirs,
  provider: {
    readonly userMounts: readonly IdentityMount[];
    readonly machServices: SeatbeltPolicyInput["machServices"];
    readonly developerDir: string | undefined;
  },
): Effect.Effect<SandboxSetup, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const toolchain = yield* hostPathToolchainFromEnv({
      coveredRoots: SYSTEM_READ_ROOTS,
      deniedRoots: [],
    });
    const developerDir = yield* developerDirReadRoot(
      fs,
      yield* trustedDeveloperDir(options.env, provider.developerDir),
    );
    const mounts = (yield* Effect.all(
      [...options.mounts, ...provider.userMounts].map((m) => realMount(fs, m)),
    )).flatMap((m) => (Option.isSome(m) ? [m.value] : []));
    const policy = buildSeatbeltPolicy({
      readableRoots: [
        ...SYSTEM_READ_ROOTS,
        dirs.bin,
        ...Option.toArray(developerDir),
        ...toolchain.readableDirs,
        ...mounts.filter((m) => m.readonly).map((m) => m.hostPath),
      ],
      writableRoots: [
        ...mounts.filter((m) => !m.readonly).map((m) => m.hostPath),
        dirs.home,
        dirs.tmp,
      ],
      protectedPaths: [
        ...mounts.filter((m) => m.readonly).map((m) => m.hostPath),
        // Even when a writable mount covers the temp dir: see PrivateDirs.
        dirs.closing,
      ],
      hostHome: homedir(),
      machServices: provider.machServices,
    });
    return {
      policy,
      env: sandboxEnv(options.env, dirs, toolchain.pathEntries),
    };
  });

/** The `sandbox-exec` arguments that run `sh -c command` under `policy`. */
export const sandboxExecArgs = (
  policy: SeatbeltPolicy,
  command: string,
): string[] => [
  "-p",
  policy.profile,
  ...policy.params.map(([key, value]) => `-D${key}=${value}`),
  "--",
  "/bin/sh",
  "-c",
  command,
];

/**
 * Maps an in-sandbox path to the host file behind it. Paths are host paths,
 * except the logical private home, `/home/agent`, which is the private dir.
 */
export const toHostPath = (
  path: string,
  dirs: PrivateDirs,
  mounts: BindMountCreateOptions["mounts"],
): string => {
  const p = posix.normalize(path);
  if (mounts.some((m) => isWithin(p, m.hostPath))) {
    return p;
  }
  if (isWithin(p, SANDBOX_HOME)) {
    return join(dirs.home, posix.relative(SANDBOX_HOME, p));
  }
  return p;
};
