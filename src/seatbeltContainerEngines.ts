/**
 * The container-engine paths a `seatbelt()` profile denies
 * (src/seatbeltProfile.ts): a container engine's socket is a way out of any
 * sandbox. Docker's, Colima's and OrbStack's are from Google Gemini CLI
 * (Apache-2.0, https://github.com/google-gemini/gemini-cli,
 * packages/cli/src/utils/sandbox-macos-*.sb); Podman's are from Podman's
 * pkg/machine/env (https://github.com/containers/podman).
 */

import { posix } from "node:path";

/** Container-engine sockets and state under the host home, never reachable. */
const HOME_DIRS = [
  ".docker",
  ".colima",
  ".orbstack",
  ".lima",
  ".rd",
  // Podman machines, every provider (qemu, applehv, libkrun): their sockets,
  // SSH keys and configs.
  ".local/share/containers/podman/machine",
  ".config/containers/podman/machine",
];

const SOCKETS = [
  "/private/var/run/docker.sock",
  "/private/var/run/com.docker.vmnetd.sock",
];

/**
 * Container-engine dirs outside the home: Podman's runtime dir, which holds
 * its machines' API sockets, is `$TMPDIR/podman`, or `/tmp/podman` without a
 * `TMPDIR`.
 */
const DIRS = ["/private/tmp/podman"];

/** Podman's runtime dir under any user's temp dir (`/var/folders/…/T`). Fixed text, with no path from the caller. */
const PATTERNS = ["^/private/var/folders/[^/]+/[^/]+/T/podman(/|$)"];

/**
 * The SBPL filters matching every container-engine path, one per line, each
 * path a `(param …)` from `ref`.
 */
export const containerEngineFilters = (
  hostHome: string,
  ref: (prefix: string, value: string) => string,
): string =>
  [
    ...SOCKETS.map((socket) => `  (literal ${ref("ENGINE", socket)})`),
    ...[...HOME_DIRS.map((name) => posix.join(hostHome, name)), ...DIRS].map(
      (dir) => `  (subpath ${ref("ENGINE", dir)})`,
    ),
    ...PATTERNS.map((pattern) => `  (regex #"${pattern}")`),
  ].join("\n");
