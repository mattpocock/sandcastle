/**
 * Interrupt teardown for the Cloudflare sandbox provider (`cloudflare.ts`).
 * A sandbox runs until its inactivity timeout, so a run interrupted before
 * `close()` would leave it running, and billed, until then.
 */

import { spawn } from "node:child_process";
import { registerShutdown } from "../shutdownRegistry.js";

/** Deletes the sandbox at `process.argv[1]`, with the token from the env. */
const DELETE_SCRIPT =
  "fetch(process.argv[1], { method: 'DELETE', headers: { Authorization: 'Bearer ' + process.env.SANDCASTLE_CLOUDFLARE_TOKEN } }).catch(() => {});";

/**
 * Register a teardown that destroys the sandbox if the process is
 * interrupted (`SIGINT`/`SIGTERM`) or exits before it is unregistered.
 * Shutdown teardowns are synchronous, so the delete runs in a detached child
 * process, which outlives this one and finishes it.
 *
 * @returns An idempotent function that unregisters the teardown.
 */
export const registerSandboxDeletion = (
  url: string,
  token: string,
  sandboxId: string,
): (() => void) =>
  registerShutdown(() => {
    const target = new URL(`/v1/sandboxes/${sandboxId}`, url).toString();
    spawn(process.execPath, ["-e", DELETE_SCRIPT, target], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, SANDCASTLE_CLOUDFLARE_TOKEN: token },
    }).unref();
  });
