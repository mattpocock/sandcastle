import { realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { SANDBOX_EXEC } from "../native/seatbeltPreflight.js";
import { sandboxExecArgs } from "../native/seatbeltProfile.js";
import { LIFELINE_FD } from "./localKeeperServer.js";
import type { LocalSetup } from "./localProviderSandbox.js";
import type { LocalSandboxFolder } from "./localSandboxState.js";
import type { LocalSettings, LocalToolchainRoots } from "./localToolchain.js";
import {
  hostPathDirs,
  hostToolchain,
  hostToolchainRuns,
  requireTools,
} from "./localToolchain.js";
import { hostDeveloperDirRoots } from "./seatbeltDeveloperDir.js";
import type { SeatbeltPolicy } from "./seatbeltPolicy.js";
import { SYSTEM_READ_ROOTS, sandboxPolicy } from "./seatbeltPolicy.js";

// The argv and env of each seatbelt() command: `sandbox-exec` with the
// sandbox's profile, run by its keeper. Seatbelt can't remap paths, so the
// sandbox sees its folder's home and tmp at their real host paths, and the
// host toolchain read-only at its own. Nothing else of the host's: no
// checkout, no home, no host tmp.

/** What a sandbox is made of, kept in its folder so a reattach reads it back. */
export type SeatbeltSettings = LocalSettings & {
  /** `create.unixSockets`: Unix sockets it may connect to beyond its own. */
  readonly unixSockets: readonly string[];
  /** `create.machServices`: the extra Mach services it may register or look up. */
  readonly machServices: {
    readonly register: readonly string[];
    readonly lookup: readonly string[];
  };
  /** `create.fsevents`: whether it may use FSEvents, to watch a folder. */
  readonly fsevents: boolean;
};

const FALLBACK_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/** Folders whose contents the sandbox never sees, beyond what it's given. */
const HIDDEN_ROOTS = [
  "/Users",
  "/Volumes",
  "/private/tmp",
  "/private/var/folders",
];

const realOrNothing = async (path: string): Promise<string[]> =>
  realpath(path).then(
    (real) => [real],
    () => [],
  );

/**
 * A socket's real path, as Seatbelt matches it (`/tmp/…` is
 * `/private/tmp/…`): its folder's real path and its own name, so a socket
 * that doesn't exist yet still resolves. The path as given if its folder
 * doesn't exist.
 */
const realSocketPath = async (path: string): Promise<string> =>
  realpath(dirname(path)).then(
    (dir) => join(dir, basename(path)),
    () => path,
  );

/**
 * Runs `command` under a watcher: a background shell blocked on the
 * keeper's lifeline, which SIGKILLs the command's process group (never
 * `kill -1`: there's no PID namespace, so that would be every process the
 * user has) once the keeper dies, however it dies. The command itself runs
 * without the lifeline. The keeper kills the group as the command exits, so
 * the watcher never outlives it.
 */
const WATCHED = `{ read -r _ || :; kill -9 0; } <&${LIFELINE_FD} >/dev/null 2>&1 &
exec ${LIFELINE_FD}<&-
exec /bin/sh -c "$1"`;

/** The sandbox's profile: its own home and tmp, and the host toolchain read-only. */
const policyFor = async ({
  home,
  tmp,
  toolchain,
  settings,
}: {
  readonly home: string;
  readonly tmp: string;
  readonly toolchain: Awaited<ReturnType<typeof hostToolchain>>;
  readonly settings: SeatbeltSettings;
}): Promise<SeatbeltPolicy> => {
  const extra = settings.toolchainPaths;
  const hidden = await Promise.all(
    [homedir(), tmpdir(), ...HIDDEN_ROOTS].map(async (dir) =>
      realOrNothing(dir),
    ),
  );
  const extraReal = await Promise.all(
    extra.map(async (dir) => realOrNothing(dir)),
  );
  return sandboxPolicy({
    readableRoots: [
      ...SYSTEM_READ_ROOTS,
      ...(await hostDeveloperDirRoots()),
      ...toolchain.readableDirs,
      ...extraReal.flat(),
    ],
    writableRoots: [home, tmp],
    lookupPaths: [...toolchain.pathEntries, ...extra],
    hiddenRoots: hidden.flat(),
    network: settings.network,
    hostHome: homedir(),
    unixSockets: await Promise.all(
      settings.unixSockets.map(async (path) => realSocketPath(path)),
    ),
    machServices: settings.machServices,
    fsevents: settings.fsevents,
  });
};

/**
 * A command's env: the sandbox's folders, then the sandbox's and command's
 * env, which win. Claude Code ignores TMPDIR and writes under
 * CLAUDE_CODE_TMPDIR, or /tmp, which the policy denies. xcrun (behind
 * /usr/bin/git) caches its lookups in the host's per-user temp dir, not
 * TMPDIR, and prints an error on every call when it can't: `xcrun_db` moves
 * the cache file into the sandbox's tmp.
 */
const commandEnv = (
  dirs: {
    readonly path: readonly string[];
    readonly home: string;
    readonly tmp: string;
  },
  env: Readonly<Record<string, string>>,
): Record<string, string> => ({
  PATH: dirs.path.join(":"),
  HOME: dirs.home,
  TMPDIR: dirs.tmp,
  CLAUDE_CODE_TMPDIR: dirs.tmp,
  xcrun_db: join(dirs.tmp, "xcrun_db"),
  ...env,
});

/** What seatbelt() shows of the host, and keeps hidden, whatever its PATH names. */
const SEATBELT_ROOTS: LocalToolchainRoots = {
  systemDirs: SYSTEM_READ_ROOTS,
  deniedRoots: [],
};

/**
 * True when seatbelt() can run `command` from the host `PATH`: init's agent
 * CLI check, on the toolchain seatbelt() itself would show.
 */
export const seatbeltRunsHostCommand = async (
  command: string,
): Promise<boolean> => hostToolchainRuns(command, SEATBELT_ROOTS);

/**
 * How to run commands in the sandbox in `folder`. Rejects, before anything
 * runs, when a required tool isn't on the host PATH.
 */
export const seatbeltSetup = async (
  folder: LocalSandboxFolder,
  settings: SeatbeltSettings,
): Promise<LocalSetup> => {
  // Seatbelt matches real paths (/private/var/…, not /var/…).
  const real = await realpath(folder.path);
  const home = join(real, "home");
  const tmp = join(real, "tmp");
  const extra = settings.toolchainPaths;
  const toolchain = await hostToolchain(await hostPathDirs(), SEATBELT_ROOTS);
  const found = [...toolchain.pathEntries, ...extra];
  const path = found.length > 0 ? found : FALLBACK_PATH;
  await requireTools("seatbelt", path);
  const policy = await policyFor({ home, tmp, toolchain, settings });
  return {
    workingDirectory: join(home, "workspace"),
    launch: ({ command, workingDirectory, sudo, env }) => {
      if (sudo) {
        throw new Error(
          "seatbelt() has no root: exec with `sudo: true` isn't supported. Install what you need on the host, or into the sandbox's home.",
        );
      }
      // `cd` in the sandbox: the keeper, outside it, can't see the folder it names.
      const script = `cd -- "$2" || exit 1\n${WATCHED}`;
      return {
        argv: [
          SANDBOX_EXEC,
          ...sandboxExecArgs(policy, script),
          "sh",
          command,
          workingDirectory,
        ],
        env: commandEnv({ path, home, tmp }, env),
        endGroupOnExit: true,
      };
    },
  };
};
