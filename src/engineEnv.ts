// How a sandbox's env reaches `docker run` / `podman run` without its values
// on the CLI's command line, where any local process can read them. Each key
// goes on argv as `-e KEY`, and its value goes in the env of the CLI process,
// which the CLI reads it from.
//
// Some keys stay `-e KEY=value`, because the CLI itself reads them: putting
// the sandbox's value in the CLI's env would change what the CLI does (a
// sandbox `HOME` of /home/agent would hide the user's engine config and
// contexts, a sandbox `DOCKER_HOST` would point the CLI at another daemon).
// The same goes for keys the dynamic loader of the CLI process reads: a
// sandbox `LD_PRELOAD` naming a library in the image would load, or fail to
// load, on the host.

/** Keys the engine CLIs (or Node, finding the CLI) read from their own env. */
const CLI_KEYS = new Set([
  "ALL_PROXY",
  "APPDATA",
  "COMSPEC",
  "DBUS_SESSION_BUS_ADDRESS",
  "GODEBUG",
  "GOGC",
  "GOMAXPROCS",
  "GOMEMLIMIT",
  "GOTRACEBACK",
  "HOME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "LOCALAPPDATA",
  "LOGNAME",
  "NO_PROXY",
  "PATH",
  "PATHEXT",
  "PROGRAMDATA",
  "REGISTRY_AUTH_FILE",
  "SHELL",
  "SSH_AUTH_SOCK",
  "SSL_CERT_DIR",
  "SSL_CERT_FILE",
  "STORAGE_DRIVER",
  "STORAGE_OPTS",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "USER",
  "USERPROFILE",
  "WINDIR",
]);

/**
 * Prefixes of keys the engine CLIs read: Docker's, BuildKit's, Podman's and
 * containers' own, XDG dirs. Also the dynamic loader's, which loads the CLI:
 * `LD_` on Linux (glibc reads a dozen or more, `LD_PRELOAD`,
 * `LD_LIBRARY_PATH`, `LD_AUDIT` among them), `DYLD_` on macOS. Prefixes,
 * not names, because the loaders' lists are long and grow.
 */
const CLI_KEY_PREFIXES = [
  "BUILDAH_",
  "BUILDKIT_",
  "BUILDX_",
  "CONTAINER_",
  "CONTAINERS_",
  "DOCKER_",
  "DYLD_",
  "LD_",
  "PODMAN_",
  "XDG_",
  "_CONTAINERS_",
];

const isCliKey = (key: string): boolean => {
  const upper = key.toUpperCase();
  return (
    CLI_KEYS.has(upper) ||
    CLI_KEY_PREFIXES.some((prefix) => upper.startsWith(prefix))
  );
};

/** The `-e` flags for `<engine> run`, and the env to run the CLI with. */
export interface EngineEnv {
  readonly flags: string[];
  readonly childEnv: NodeJS.ProcessEnv;
}

/**
 * Splits `env` into `-e KEY` flags and the CLI's env (`host` plus the
 * sandbox's values, which win). A key stays `-e KEY=value` when its value
 * can't travel through the CLI's env:
 *
 * - it's empty (nothing to hide, and Windows can't hold an empty variable),
 * - the CLI reads it and the sandbox's value differs from the host's,
 * - on Windows, where env names are case-insensitive, an earlier key
 *   differs from it only in case.
 */
export const engineEnv = (
  env: Readonly<Record<string, string>>,
  host: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): EngineEnv => {
  const caseInsensitive = platform === "win32";
  const fold = (key: string): string =>
    caseInsensitive ? key.toUpperCase() : key;
  const hostValues = new Map(
    Object.entries(host).map(([key, value]) => [fold(key), value] as const),
  );
  const hostValue = (key: string): string | undefined =>
    hostValues.get(fold(key));

  /** Values the CLI's env carries, by folded key. */
  const carried = new Map<string, readonly [string, string]>();
  const flags = Object.entries(env).flatMap(([key, value]) => {
    const inline = ["-e", `${key}=${value}`];
    if (value === "" || key.includes("=") || carried.has(fold(key))) {
      return inline;
    }
    if (isCliKey(key) && hostValue(key) !== value) {
      return inline;
    }
    carried.set(fold(key), [key, value]);
    return ["-e", key];
  });
  const childEnv: NodeJS.ProcessEnv = {
    ...Object.fromEntries(
      Object.entries(host).filter(([key]) => !carried.has(fold(key))),
    ),
    ...Object.fromEntries(carried.values()),
  };
  return { flags, childEnv };
};
