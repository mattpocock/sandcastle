import { spawnSync } from "node:child_process";

/**
 * The native sandbox providers' tools: which OS each runs on, and how to tell
 * whether its tool works on this host. tests/helpers/localAgents.ts turns
 * them into each suite's skip.
 */
export interface NativeProviderCase {
  /** As it reads in test names and errors, e.g. `bwrap()`. */
  readonly name: string;
  readonly platform: NodeJS.Platform;
  /** The command that installs or enables the tool, shown when CI lacks it. */
  readonly setupHint: string;
  /** Whether the provider's tool works on this host. */
  readonly isUsable: () => boolean;
}

export const NATIVE_PROVIDERS: readonly NativeProviderCase[] = [
  {
    name: "bwrap()",
    platform: "linux",
    setupHint:
      "sudo apt-get install -y bubblewrap && sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0",
    isUsable: () =>
      spawnSync("bwrap", ["--ro-bind", "/", "/", "true"]).status === 0,
  },
  {
    name: "seatbelt()",
    platform: "darwin",
    setupHint:
      "nothing to install: run on macOS 14 or later, outside any other Seatbelt sandbox",
    isUsable: () =>
      spawnSync("/usr/bin/sandbox-exec", [
        "-p",
        "(version 1)(allow default)",
        "--",
        "/usr/bin/true",
      ]).status === 0,
  },
];

const ciIsSet = (): boolean => {
  const ci = process.env["CI"];
  return ci !== undefined && ci !== "" && ci !== "false";
};

/**
 * Whether a suite skips this provider here: on another OS, or where its tool
 * is missing on a contributor's machine. With `CI` set a missing tool doesn't
 * skip, so {@link assertUsable} fails the suite instead of CI silently
 * skipping it.
 */
export const skipsHere = (provider: NativeProviderCase): boolean =>
  process.platform !== provider.platform ||
  (!ciIsSet() && !provider.isUsable());

/** Throws, naming the setup command, when the provider's tool doesn't work. */
export const assertUsable = (provider: NativeProviderCase): void => {
  if (!provider.isUsable()) {
    throw new Error(
      `${provider.name} isn't usable on this ${provider.platform} host, and CI is set, ` +
        `so the suite can't skip it. Set it up with: ${provider.setupHint}`,
    );
  }
};
