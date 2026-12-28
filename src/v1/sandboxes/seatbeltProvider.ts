// seatbelt(), the Seatbelt provider factory for macOS. Its entry point is ./seatbelt.ts.

import type { SandboxProvider } from "../SandboxProvider.js";
import { createSandboxProvider } from "../SandboxProvider.js";
import { checkMachServices } from "../native/seatbeltMachServices.js";
import { localSettings } from "./localToolchain.js";
import type { SeatbeltNative } from "./seatbeltSandbox.js";
import {
  createSeatbeltSandbox,
  getSeatbeltSandbox,
  spawnInSeatbeltSandbox,
} from "./seatbeltSandbox.js";

/**
 * What a seatbelt() sandbox is made of. There's no `env` (it goes to
 * `createSandbox`, then to each command), no time limit (`timeLimitMinutes`
 * on `createSandbox`), and no mounts: nothing of yours is visible in the
 * sandbox, so clone your repo into its working directory.
 */
export interface SeatbeltCreateOptions {
  /**
   * `"host"` (the default) shares the host's network, so the sandbox
   * reaches anything the host can, its `localhost` included. `"none"`
   * allows no IP traffic at all: no clone, no agent API, no finish report.
   */
  readonly network?: "host" | "none";
  /**
   * Extra host folders to show read-only, at their own paths, and add to
   * the sandbox's `PATH`: a tool installed outside the host `PATH`, say.
   * Absolute paths; your home folder, `/` and the folders above your home
   * are refused. One that doesn't exist is skipped.
   */
  readonly toolchainPaths?: readonly string[];
  /**
   * Host Unix sockets the sandbox may connect to, by absolute path: an
   * ssh-agent's (`SSH_AUTH_SOCK`) or a gpg-agent's, say. By default it may
   * connect only to sockets in its own folders and the DNS resolver's. Each
   * is allowed by its exact path, and nothing else in its folder shows. A
   * container engine's socket stays denied even if listed. A socket opens
   * whatever its server does: an ssh-agent signs with your keys.
   */
  readonly unixSockets?: readonly string[];
  /**
   * Extra Mach services the sandbox may register (`register`) or look up
   * (`lookup`); by default it may register none and look up only a short
   * list of system services. A name ending in `*` is a prefix:
   * `"org.chromium.*"` matches every name starting `org.chromium.`. A bare
   * `"*"` isn't allowed, and `seatbelt()` throws on a name with quotes,
   * parens or whitespace. It widens Mach IPC only, never file or network
   * access. Headless Chromium needs `register: ["org.chromium.*"]` and
   * `lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"]`.
   */
  readonly machServices?: {
    readonly register?: readonly string[];
    readonly lookup?: readonly string[];
  };
  /**
   * `true` allows FSEvents, so watching a folder works: `fs.watch` on a
   * directory, and recursive watch mode in test runners and dev servers.
   * Off by default, because it also lets the sandbox see the names of files
   * outside its readable paths, and when they change. Without it, such a
   * watcher fails at once; use a polling watcher instead.
   */
  readonly fsevents?: boolean;
}

/** `create.unixSockets`, checked: each an absolute path. */
const unixSocketPaths = (paths: readonly string[]): string[] =>
  paths.map((path) => {
    if (!path.startsWith("/") || path.includes("\0")) {
      throw new TypeError(
        `seatbelt(): create.unixSockets must be absolute paths, got ${JSON.stringify(path)}`,
      );
    }
    return path;
  });

/** `create.fsevents`, checked: a boolean, `false` when absent. */
const fseventsOption = (fsevents: unknown): boolean => {
  if (fsevents !== undefined && typeof fsevents !== "boolean") {
    throw new TypeError(
      `seatbelt(): create.fsevents must be a boolean, got ${JSON.stringify(fsevents)}`,
    );
  }
  return fsevents === true;
};

/** Options for `seatbelt()`. */
export interface SeatbeltOptions {
  /** What each sandbox is made of. Ignored by `reattachSandbox`, which reads it back from the sandbox. */
  readonly create?: SeatbeltCreateOptions;
}

/**
 * A provider of Seatbelt sandboxes, on this Mac (macOS 14 or later). A
 * drop-in for a remote provider: each sandbox starts with an empty working
 * directory to clone into, and nothing of the caller's is visible in it (no
 * checkout, no home, no host tmp). It runs the host's own toolchain,
 * read-only: the system folders (Homebrew's included), and the folders on
 * the host `PATH` that hold `node`, `git`, `gh` and the agent CLIs. The host
 * needs all of those. `createSandbox` fails on any other OS.
 *
 * Each command runs under the system `/usr/bin/sandbox-exec` with a
 * deny-by-default profile that can read and write only the sandbox's own
 * home and tmp. Seatbelt can't remap paths, so those are at their real host
 * paths: the working directory is `<stateDirectory>/home/workspace`.
 *
 * Each sandbox is a folder under `$XDG_STATE_HOME/sandcastle/sandboxes/`
 * (default `~/.local/state`), owned by a keeper: a host process started at
 * create in its own session, which runs every command in the sandbox. At
 * the kill time, or on `close()`, it kills them all, by process group, and
 * removes the folder. Its sandboxes are detachable: detached work runs
 * under the keeper, so it outlives your process, though not a reboot or a
 * logout. Each command gets its env through its own environment, never its
 * command line. There's no root: `exec` with `sudo: true` rejects. `native`
 * holds the sandbox's folder.
 *
 * @example
 * ```ts
 * import { createSandbox } from "@ai-hero/sandcastle/v1";
 * import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
 *
 * await using sandbox = await createSandbox({
 *   provider: seatbelt(),
 *   env: { GH_TOKEN: token, CLAUDE_CODE_OAUTH_TOKEN: claudeToken },
 *   timeLimitMinutes: 60,
 * });
 * await sandbox.exec('git clone "https://x-access-token:$GH_TOKEN@github.com/you/repo.git" .');
 * ```
 */
export const seatbelt = (
  options: SeatbeltOptions = {},
): SandboxProvider<SeatbeltNative, true> => {
  const machServices = options.create?.machServices ?? {};
  checkMachServices("seatbelt", machServices);
  const settings = {
    ...localSettings("seatbelt", options.create),
    unixSockets: unixSocketPaths(options.create?.unixSockets ?? []),
    machServices: {
      register: [...(machServices.register ?? [])],
      lookup: [...(machServices.lookup ?? [])],
    },
    fsevents: fseventsOption(options.create?.fsevents),
  };
  return createSandboxProvider({
    name: "seatbelt",
    create: async (createOptions) =>
      createSeatbeltSandbox(settings, createOptions),
    detach: {
      spawnDetached: spawnInSeatbeltSandbox,
      get: getSeatbeltSandbox,
    },
  });
};
