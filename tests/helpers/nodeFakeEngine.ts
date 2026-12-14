import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { vi } from "vitest";

/**
 * A git repo with one commit on `main`, and a fake `docker` or `podman` first
 * on PATH that runs on every platform, Windows included: Node itself, under
 * the engine's name (a symlink, or on Windows a copy of `node.exe`, as
 * `spawn` can't run a script there without a shell), with `NODE_OPTIONS`
 * preloading a script that plays the engine and exits before Node would
 * look for a script to run. The preload leaves every other Node process
 * alone.
 *
 * The fake logs `run <name>` when a `run` starts and `run finished` when it
 * ends, `slowRunMs` later, and `rm <args>` for each `rm`. It answers
 * `podman machine list` with a running machine. With `failFirstRm`, the
 * first `rm` fails (after logging); with `failExec`, every `exec` fails.
 * Every other call succeeds silently.
 */
export interface NodeFakeEngine {
  /** Host path to the repo. */
  readonly repo: string;
  /** The fake's log, one line per event, in order. */
  readonly log: () => string[];
  /** Restores the env and removes the repo and the fake. */
  readonly cleanup: () => void;
}

/** Runs in every Node process started with the fake's NODE_OPTIONS. */
const PRELOAD = String.raw`
const fs = require("node:fs");
const path = require("node:path");
if (path.parse(process.argv0).name === process.env.SANDCASTLE_FAKE_ENGINE) {
  // Node took the subcommand for its script and resolved it to a path.
  const command = path.basename(process.argv[1] ?? "");
  const args = process.argv.slice(2);
  const log = (line) =>
    fs.appendFileSync(process.env.SANDCASTLE_FAKE_ENGINE_LOG, line + "\n");
  if (command === "machine") process.stdout.write('[{"Running":true}]\n');
  if (command === "rm") {
    log("rm " + args.join(" "));
    const first = path.join(path.dirname(process.env.SANDCASTLE_FAKE_ENGINE_LOG), "rm-failed");
    if (process.env.SANDCASTLE_FAKE_FAIL_FIRST_RM === "1" && !fs.existsSync(first)) {
      fs.writeFileSync(first, "");
      process.exit(1);
    }
  }
  if (command === "exec" && process.env.SANDCASTLE_FAKE_FAIL_EXEC === "1") process.exit(1);
  if (command === "run") {
    log("run " + args[args.indexOf("--name") + 1]);
    const ms = Number(process.env.SANDCASTLE_FAKE_RUN_MS);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    log("run finished");
  }
  process.exit(0);
}
`;

export const setUpNodeFakeEngine = (
  engine: "docker" | "podman",
  repoPrefix: string,
  options?: {
    readonly slowRunMs?: number;
    readonly failFirstRm?: boolean;
    readonly failExec?: boolean;
  },
): NodeFakeEngine => {
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), repoPrefix)));
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  };
  git("init", "-b", "main");
  writeFileSync(path.join(repo, "a.txt"), "a");
  git("add", ".");
  git("commit", "-m", "init");

  const binDir = realpathSync(
    mkdtempSync(path.join(tmpdir(), `e2e-node-fake-${engine}-`)),
  );
  const preload = path.join(binDir, "fake-engine.cjs");
  const log = path.join(binDir, "log");
  writeFileSync(preload, PRELOAD);
  if (process.platform === "win32") {
    copyFileSync(process.execPath, path.join(binDir, `${engine}.exe`));
  } else {
    symlinkSync(process.execPath, path.join(binDir, engine));
  }
  vi.stubEnv("PATH", `${binDir}${path.delimiter}${process.env["PATH"] ?? ""}`);
  // NODE_OPTIONS reads a backslash as an escape, and Windows takes `/` too.
  const preloadArg = preload.replaceAll("\\", "/");
  vi.stubEnv(
    "NODE_OPTIONS",
    `${process.env["NODE_OPTIONS"] ?? ""} --require "${preloadArg}"`.trim(),
  );
  vi.stubEnv("SANDCASTLE_FAKE_ENGINE", engine);
  vi.stubEnv("SANDCASTLE_FAKE_ENGINE_LOG", log);
  vi.stubEnv("SANDCASTLE_FAKE_RUN_MS", String(options?.slowRunMs ?? 0));
  vi.stubEnv(
    "SANDCASTLE_FAKE_FAIL_FIRST_RM",
    options?.failFirstRm === true ? "1" : "",
  );
  vi.stubEnv(
    "SANDCASTLE_FAKE_FAIL_EXEC",
    options?.failExec === true ? "1" : "",
  );

  return {
    repo,
    log: () =>
      existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : [],
    cleanup: () => {
      vi.unstubAllEnvs();
      rmSync(repo, { recursive: true, force: true });
      // On Windows a fake still exiting holds its .exe open for a moment.
      rmSync(binDir, {
        recursive: true,
        force: true,
        maxRetries: 20,
        retryDelay: 100,
      });
    },
  };
};
