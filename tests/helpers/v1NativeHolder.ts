import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

// Runs tests/helpers/holdV1NativeSandbox.ts in a separate Node process,
// which opens a v1 local sandbox and starts a `sleep` in it, for the tests
// that SIGKILL the process holding a sandbox.

const TSX_LOADER = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const TESTS_TSCONFIG = path.join(import.meta.dirname, "..", "tsconfig.json");
/** A script handed to a subprocess, not an import. */
const HOLDER = path.join(import.meta.dirname, "holdV1NativeSandbox.ts");

const Held = z.object({ sandboxId: z.string() });

/**
 * Starts the holder with this process's env (its `XDG_STATE_HOME` included),
 * and resolves once it has called `exec` with `sleep <seconds>`: with the
 * holder, still running for the caller to kill, and its sandbox's id.
 */
export const spawnV1NativeHolder = async (
  provider: "bwrap" | "seatbelt",
  seconds: string,
): Promise<{ readonly holder: ChildProcess; readonly sandboxId: string }> => {
  const holder = spawn(
    process.execPath,
    ["--import", TSX_LOADER, HOLDER, provider, seconds],
    {
      env: { ...process.env, TSX_TSCONFIG_PATH: TESTS_TSCONFIG },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stderr = "";
  holder.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  // Settles, never rejects: the caller kills the holder later.
  const exited = once(holder, "exit").then(() => undefined);
  const received = once(holder.stdout, "data").then((chunk: unknown[]) =>
    Held.parse(JSON.parse(String(chunk[0]))),
  );
  const held = await Promise.race([received, exited]);
  if (held === undefined) {
    throw new Error(`The sandbox holder exited early:\n${stderr}`);
  }
  return { holder, sandboxId: held.sandboxId };
};
