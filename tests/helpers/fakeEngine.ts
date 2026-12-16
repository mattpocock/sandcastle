import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { vi } from "vitest";

/**
 * A git repo with one commit on `main`, and a fake `docker` or `podman` first
 * on PATH, for tests of docker() and podman() that run no real engine. The
 * fake is a POSIX shell script, so callers skip Windows.
 *
 * The fake records the arguments of each `<engine> run`, one per line, the
 * env each of its `-e` flags gives the container (`-e KEY=value` as written,
 * `-e KEY` from the CLI's own env, as the real CLIs read it), and the CLI's
 * own env; it answers `podman machine list` (checked on macOS) with a running machine;
 * an `<engine> exec` runs its command (from `sh` on) on the host, as the
 * container would, except that one whose command contains
 * `fake-engine-sigterm` prints `partial` and then gets SIGTERM before the
 * command ends. Like the real `docker` and `podman` CLIs, it traps the signal
 * and exits 0. It logs the arguments of each `<engine> rm` once it has
 * finished; with `slowFirstRmSeconds`, the first `rm` sleeps that long before
 * it finishes, like a removal held up by a slow exec session's shutdown.
 * Every other call succeeds silently.
 */
export interface FakeEngineWorld {
  /** Host path to the repo. */
  readonly repo: string;
  /** The arguments of the last `<engine> run`, starting with `run`. */
  readonly runArgs: () => string[];
  /** The env the last `<engine> run`'s `-e` flags give the container. */
  readonly containerEnv: () => Record<string, string>;
  /** A variable in the last `<engine> run` CLI's own env, if it was set. */
  readonly cliEnv: (key: string) => string | undefined;
  /** The arguments of each `<engine> rm` that finished, one line each. */
  readonly finishedRms: () => string[];
  /** Restores PATH and removes the repo and the fake. */
  readonly cleanup: () => void;
}

export const setUpFakeEngine = (
  engine: "docker" | "podman",
  repoPrefix: string,
  options?: { readonly slowFirstRmSeconds?: number },
): FakeEngineWorld => {
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), repoPrefix)));
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  };
  git("init", "-b", "main");
  writeFileSync(path.join(repo, "a.txt"), "a");
  git("add", ".");
  git("commit", "-m", "init");

  const binDir = mkdtempSync(path.join(tmpdir(), `e2e-fake-${engine}-`));
  const runLog = path.join(binDir, "run-args");
  const containerEnvLog = path.join(binDir, "container-env");
  const cliEnvLog = path.join(binDir, "cli-env");
  const rmLog = path.join(binDir, "rm-args");
  const rmStarted = path.join(binDir, "rm-started");
  writeFileSync(
    path.join(binDir, engine),
    [
      "#!/bin/sh",
      `if [ "$1" = run ]; then`,
      `  printf '%s\\n' "$@" > '${runLog}'`,
      // Each `-e` entry as NUL-terminated KEY=value; `-e KEY` only if set.
      `  : > '${containerEnvLog}'; flag=`,
      `  for arg in "$@"; do`,
      `    if [ "$flag" = -e ]; then`,
      `      case "$arg" in`,
      `        *=*) printf '%s\\000' "$arg" >> '${containerEnvLog}';;`,
      `        *) if value=$(printenv "$arg"); then printf '%s=%s\\000' "$arg" "$value" >> '${containerEnvLog}'; fi;;`,
      `      esac`,
      `      flag=`,
      `    else`,
      `      flag=$arg`,
      `    fi`,
      `  done`,
      `  env > '${cliEnvLog}'`,
      `fi`,
      `if [ "$1" = rm ]; then`,
      ...(options?.slowFirstRmSeconds === undefined
        ? []
        : [
            `  if [ ! -e '${rmStarted}' ]; then : > '${rmStarted}'; sleep ${options.slowFirstRmSeconds}; fi`,
          ]),
      `  echo "$*" >> '${rmLog}'`,
      `fi`,
      `if [ "$1" = machine ]; then echo '[{"Running":true}]'; fi`,
      `if [ "$1" = exec ]; then`,
      `  case "$*" in *fake-engine-sigterm*) trap 'exit 0' TERM; echo partial; kill -TERM $$; sleep 5;; esac`,
      // Drop `exec`, its flags and the container name, up to `sh -c …`.
      `  shift; while [ "$#" -gt 0 ] && [ "$1" != sh ]; do shift; done`,
      `  exec "$@"`,
      "fi",
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${binDir}${path.delimiter}${process.env["PATH"] ?? ""}`);

  return {
    repo,
    runArgs: () => readFileSync(runLog, "utf8").trimEnd().split("\n"),
    containerEnv: () =>
      Object.fromEntries(
        readFileSync(containerEnvLog, "utf8")
          .split("\0")
          .filter((entry) => entry !== "")
          .map((entry) => {
            const eq = entry.indexOf("=");
            return [entry.slice(0, eq), entry.slice(eq + 1)];
          }),
      ),
    cliEnv: (key) =>
      readFileSync(cliEnvLog, "utf8")
        .split("\n")
        .find((line) => line.startsWith(`${key}=`))
        ?.slice(key.length + 1),
    finishedRms: () =>
      existsSync(rmLog)
        ? readFileSync(rmLog, "utf8").trimEnd().split("\n")
        : [],
    cleanup: () => {
      vi.unstubAllEnvs();
      rmSync(repo, { recursive: true, force: true });
      // A fake call can still be logging here: the container watcher's `rm`
      // starts as the sandbox holder exits, and a slow first `rm` may still
      // be running. Retry, rather than fail on ENOTEMPTY.
      rmSync(binDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    },
  };
};
