/**
 * The pieces of the `seatbelt()` provider (src/sandboxes/seatbelt.ts) that
 * don't run processes: a sandbox's private dirs, the Seatbelt policy and
 * child env for a sandbox, and the in-sandbox to host path mapping. Used only
 * by `seatbelt()`.
 */

import { homedir } from "node:os";
import { join, posix } from "node:path";
import { FileSystem } from "@effect/platform";
import { Effect, Option } from "effect";
import type { BindMountCreateOptions } from "./SandboxProvider.js";
import { hostPathToolchainFromEnv } from "./hostPathToolchain.js";
import { resolveIdentityMounts } from "./identityMounts.js";
import type { IdentityMount, MountConfig } from "./identityMounts.js";
import { developerDirReadRoot } from "./seatbeltDeveloperDir.js";
import {
  SYSTEM_READ_ROOTS,
  buildSeatbeltPolicy,
  checkMachServices,
} from "./seatbeltProfile.js";
import type { SeatbeltPolicy, SeatbeltPolicyInput } from "./seatbeltProfile.js";
import { SeatbeltError } from "./errors.js";
import MKTEMP_SHIM from "./seatbeltMktemp.sh";

/** The construction check, from its own module (it runs a process, synchronously). */
export { SANDBOX_EXEC, assertSeatbeltUsable } from "./seatbeltPreflight.js";
export type { IdentityMount, MountConfig } from "./identityMounts.js";
/** Output collection and file copies, shared by the native sandbox providers. */
export { collectOutput, copyCreatingParents } from "./nativeSandboxIo.js";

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
/** What every sandbox of one `seatbelt()` provider shares, from its options. */
export interface ProviderConfig {
  readonly userMounts: readonly IdentityMount[];
  readonly network: "host" | "none";
  readonly machServices: SeatbeltPolicyInput["machServices"];
  readonly fsevents: boolean;
}

/**
 * Checks `seatbelt()`'s `mounts`, `network`, `machServices` and `fsevents`, and throws
 * on a bad one. Runs before the macOS check, so the error shows on every OS.
 */
export const providerConfig = (options: {
  readonly mounts?: readonly MountConfig[];
  readonly network?: unknown;
  readonly machServices?: SeatbeltPolicyInput["machServices"];
  readonly fsevents?: unknown;
}): ProviderConfig => {
  checkMachServices("seatbelt", options.machServices ?? {});
  if (options.fsevents !== undefined && typeof options.fsevents !== "boolean") {
    throw new TypeError(
      `seatbelt(): fsevents must be a boolean, got ${JSON.stringify(options.fsevents)}`,
    );
  }
  return {
    userMounts: seatbeltMounts(options.mounts ?? []),
    network: seatbeltNetwork(options.network),
    machServices: options.machServices,
    fsevents: options.fsevents === true,
  };
};

/** Checks `seatbelt()`'s `network` option: `"host"` (the default) or `"none"`. */
export const seatbeltNetwork = (network: unknown): "host" | "none" => {
  if (network === undefined || network === "host") {
    return "host";
  }
  if (network === "none") {
    return network;
  }
  throw new TypeError(
    `seatbelt(): network must be "host" or "none", got ${JSON.stringify(network)}`,
  );
};

export const seatbeltMounts = (
  mounts: readonly MountConfig[],
): IdentityMount[] => resolveIdentityMounts("seatbelt", mounts, SANDBOX_HOME);

/**
 * The real host dirs behind a sandbox's private home and temp dir, and its
 * private bin dir: read-only to the sandbox, and first on its `PATH`.
 */
export interface PrivateDirs {
  readonly root: string;
  readonly home: string;
  readonly tmp: string;
  readonly bin: string;
}

/** Creates a sandbox's private dirs under the host temp dir, at their real paths. */
export const makePrivateDirs: Effect.Effect<
  PrivateDirs,
  SeatbeltError,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  // Seatbelt matches real paths (/private/var/…, not /var/…).
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectory({ prefix: "sandcastle-seatbelt-" }),
  );
  const dirs = {
    root,
    home: join(root, "home"),
    tmp: join(root, "tmp"),
    bin: join(root, "bin"),
  };
  yield* fs.makeDirectory(dirs.home);
  yield* fs.makeDirectory(dirs.tmp);
  yield* fs.makeDirectory(dirs.bin);
  // Apple's mktemp ignores TMPDIR (#1784): the shim points it there.
  const mktemp = join(dirs.bin, "mktemp");
  yield* fs.writeFileString(mktemp, MKTEMP_SHIM);
  yield* fs.chmod(mktemp, 0o755);
  return dirs;
}).pipe(
  Effect.mapError(
    (e) =>
      new SeatbeltError({
        message: `Couldn't create the seatbelt() sandbox's private dirs: ${e.message}`,
      }),
  ),
);

/** Removes a sandbox's private dirs. */
export const removePrivateDirs = (
  dirs: PrivateDirs,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs
      .remove(dirs.root, { recursive: true })
      .pipe(Effect.orElse(() => Effect.void));
  });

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

/** The policy and env shared by every exec of one sandbox. */
export const sandboxSetup = (
  options: BindMountCreateOptions,
  dirs: PrivateDirs,
  provider: ProviderConfig,
): Effect.Effect<SandboxSetup, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const toolchain = yield* hostPathToolchainFromEnv({
      coveredRoots: SYSTEM_READ_ROOTS,
      deniedRoots: [],
    });
    const developerDir = yield* developerDirReadRoot(
      fs,
      options.env["DEVELOPER_DIR"],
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
      protectedPaths: mounts.filter((m) => m.readonly).map((m) => m.hostPath),
      hostHome: homedir(),
      network: provider.network,
      machServices: provider.machServices,
      fsevents: provider.fsevents,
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
