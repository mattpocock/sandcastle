import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";

// A command may exit without reading its stdin, which breaks the pipe the host
// is still writing to. Node reports that as an `error` event on the pipe, and
// an unhandled one ends the whole host process, with every other sandbox in it
// (#845). Each `exec` here runs in its own Node process
// (tests/helpers/execUnreadStdin.ts), so a crash fails the test that caused
// it. docker() and podman() run on a fake engine (tests/helpers/fakeEngine.ts),
// a POSIX shell script, so only noSandbox() is tested on Windows.

const TSX_LOADER = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const TESTS_TSCONFIG = path.join(import.meta.dirname, "tsconfig.json");
/** A script handed to a subprocess, not an import. */
const HOST = path.join(import.meta.dirname, "helpers", "execUnreadStdin.ts");

/** Far more than any OS's pipe buffer, so the command exits mid-write. */
const LARGE = 4 * 1024 * 1024;

/** Runs the host process; its exit code, stderr and the outcome it printed. */
const runHost = async (...args: readonly string[]) => {
  const host = spawn(
    process.execPath,
    ["--import", TSX_LOADER, HOST, ...args],
    {
      env: { ...process.env, TSX_TSCONFIG_PATH: TESTS_TSCONFIG },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const [stdout, stderr] = await Promise.all([
    text(host.stdout),
    text(host.stderr),
    once(host, "close"),
  ]);
  const outcome: unknown = stdout === "" ? undefined : JSON.parse(stdout);
  return { exitCode: host.exitCode, stderr, outcome };
};

/** Each provider, and how its `exec` errors start. */
const PROVIDERS = [
  { provider: "noSandbox", failed: "exec failed" },
  { provider: "docker", failed: "docker exec failed" },
  { provider: "podman", failed: "podman exec failed" },
] as const;

describe.each(
  PROVIDERS.filter(
    ({ provider }) => process.platform !== "win32" || provider === "noSandbox",
  ),
)("$provider() exec whose stdin pipe fails", ({ provider, failed }) => {
  let dir = "";
  let cleanup = (): void => undefined;

  beforeEach(() => {
    if (provider === "noSandbox") {
      dir = mkdtempSync(path.join(tmpdir(), "e2e-stdin-pipe-"));
      cleanup = () => {
        rmSync(dir, { recursive: true, force: true });
      };
      return;
    }
    const world = setUpFakeEngine(provider, "e2e-stdin-pipe-");
    dir = world.repo;
    ({ cleanup } = world);
  });

  afterEach(() => {
    cleanup();
  });

  it("returns the result of a command that exits without reading it", async () => {
    const host = await runHost(provider, dir, String(LARGE));

    expect(host).toStrictEqual({
      exitCode: 0,
      stderr: "",
      outcome: { exitCode: 3, stdout: "unread-stdin" },
    });
  }, 30_000);

  // The codes for a pipe whose reader has gone: EOF is Windows' own.
  it.each(["EPIPE", "EOF", "ECONNRESET"])(
    "returns the command's result after %s",
    async (code) => {
      const host = await runHost(provider, dir, "1", code);

      expect(host).toStrictEqual({
        exitCode: 0,
        stderr: "",
        outcome: { exitCode: 3, stdout: "unread-stdin" },
      });
    },
    30_000,
  );

  it("rejects after any other error, as the command may not have got it all", async () => {
    const host = await runHost(provider, dir, "1", "EIO");

    expect(host).toStrictEqual({
      exitCode: 0,
      stderr: "",
      outcome: {
        rejected: `Error: ${failed}: couldn't write the command's stdin: write EIO`,
      },
    });
  }, 30_000);
});
