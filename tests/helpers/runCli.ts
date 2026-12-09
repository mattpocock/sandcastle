import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Runs the `sandcastle` CLI the way a user runs it: the built bin, in a
 * separate Node process. Nothing from the source tree is imported into the
 * test, so the tests stay on the public side of the package boundary.
 *
 * vitest's globalSetup (scripts/ensure-build.ts) rebuilds dist/ before the
 * run when it is missing or older than src/, so the bin is never stale.
 */

/** The package's `sandcastle` bin (package.json `bin`), as an absolute path. */
export const CLI_BIN = join(import.meta.dirname, "..", "..", "dist", "main.js");

/** `env` with its `PATH` replaced by `path`, when one is given. */
const withPath = (
  env: NodeJS.ProcessEnv,
  path: string | undefined,
): NodeJS.ProcessEnv => {
  if (path === undefined) {
    return env;
  }
  const rest = Object.fromEntries(
    Object.entries(env).filter(([key]) => key.toUpperCase() !== "PATH"),
  );
  return { ...rest, PATH: path };
};

/** What a CLI run left behind. */
export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs `sandcastle <args>` in `cwd` with no TTY: stdin is an empty pipe, so
 * the CLI takes its non-interactive path and every choice must come from a
 * flag. Resolves when the process exits, whatever its exit code.
 */
export const runCli = async (
  args: readonly string[],
  options: {
    readonly cwd: string;
    /** Replaces the inherited `PATH` (whatever its case on Windows). */
    readonly path?: string;
    /** Set over the inherited environment, before `path` is applied. */
    readonly env?: Readonly<Record<string, string>>;
  },
): Promise<CliResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      cwd: options.cwd,
      env: withPath({ ...process.env, ...options.env }, options.path),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      resolve({
        exitCode: code ?? (signal === null ? 1 : 128),
        stdout,
        stderr,
      });
    });
    child.stdin.end();
  });

/** A fresh git repo in a temp dir, with one commit on `main`. */
export const createTempGitRepo = (): {
  readonly dir: string;
  readonly cleanup: () => void;
} => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-cli-"));
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  };
  git("init", "-b", "main");
  git("commit", "--allow-empty", "-m", "init");
  return {
    dir,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
};
