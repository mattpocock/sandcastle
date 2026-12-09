/**
 * Cloudflare Sandboxes isolated sandbox provider. It talks over HTTP to the
 * Sandcastle bridge, a Worker you deploy once to your Cloudflare account
 * (`cloudflare-bridge/` in the Sandcastle repo), which runs each sandbox as a
 * Durable Object and its Container.
 *
 * Usage:
 *   import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
 *   await run({ agent: claudeCode("claude-opus-5"), sandbox: cloudflare() });
 */

import { randomUUID } from "node:crypto";
import { createIsolatedSandboxProvider } from "../SandboxProvider.js";
import type {
  IsolatedSandboxHandle,
  IsolatedSandboxProvider,
} from "../SandboxProvider.js";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { resolveBridge } from "./cloudflareConfig.js";
import { makeExec } from "./cloudflareExec.js";
import { makeCopyFileOut, makeCopyIn } from "./cloudflareFiles.js";
import { bridgeJson } from "./cloudflareHttp.js";
import type { Bridge } from "./cloudflareHttp.js";
import { registerSandboxDeletion } from "./cloudflareShutdown.js";

/** The bridge protocol this provider speaks. */
const BRIDGE_PROTOCOL = 1;

/** Worktree path inside the sandbox: under the `agent` user's home. */
const WORKTREE_PATH = "/home/agent/workspace";

/**
 * The options of `cloudflare()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-cloudflare#cloudflareoptions}
 */
export interface CloudflareOptions {
  /** The bridge Worker's URL, from `CLOUDFLARE_SANDBOX_URL` by default. */
  readonly url?: string;

  /** The bridge's bearer token, from `CLOUDFLARE_SANDBOX_TOKEN` by default. */
  readonly token?: string;

  /** The Container instance type, `standard-1` by default. */
  readonly instance?:
    | "lite"
    | "basic"
    | "standard-1"
    | "standard-2"
    | "standard-3"
    | "standard-4";

  /** How long the sandbox lives with no request before Cloudflare stops it, 10 minutes by default and at most 6 hours. */
  readonly inactivityTimeoutMs?: number;

  /** Environment variables injected by this provider. Merged at launch time with env resolver and agent provider env. */
  readonly env?: Record<string, string>;

  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
}

/** Check the bridge speaks this provider's protocol. */
const checkProtocol = (created: unknown): void => {
  const protocol =
    typeof created === "object" && created !== null && "protocol" in created
      ? created.protocol
      : undefined;
  if (protocol !== BRIDGE_PROTOCOL) {
    throw new Error(
      `cloudflare(): the bridge speaks protocol ${String(protocol)}, but this Sandcastle needs ${String(BRIDGE_PROTOCOL)}. Redeploy the bridge from this Sandcastle version.`,
    );
  }
};

/** Destroy a sandbox. Destroying a stopped or unknown one succeeds. */
const destroy = async (bridge: Bridge, sandboxId: string): Promise<void> => {
  await bridgeJson(bridge, {
    method: "DELETE",
    path: `/v1/sandboxes/${sandboxId}`,
    timeoutMs: 60_000,
    what: `destroying sandbox ${sandboxId}`,
  });
};

/** One sandbox: the bridge it lives behind, its id, and its `exec`. */
interface Sandbox {
  readonly bridge: Bridge;
  readonly sandboxId: string;
  readonly exec: IsolatedSandboxHandle["exec"];
}

/** Start the sandbox and make its worktree folder. */
const startSandbox = async (
  { bridge, sandboxId, exec }: Sandbox,
  options: CloudflareOptions | undefined,
): Promise<void> => {
  const created = await bridgeJson(bridge, {
    method: "POST",
    path: `/v1/sandboxes/${sandboxId}`,
    body: {
      instance: options?.instance,
      inactivityTimeoutMs: options?.inactivityTimeoutMs,
    },
    // The first start after a deploy pulls the image, which takes minutes.
    timeoutMs: 600_000,
    what: "creating a sandbox",
  });
  checkProtocol(created);
  const mkdir = await exec(`mkdir -p ${WORKTREE_PATH}`, { cwd: "/" });
  if (mkdir.exitCode !== 0) {
    throw new Error(
      `cloudflare(): could not create ${WORKTREE_PATH}: ${mkdir.stderr.trim()}`,
    );
  }
};

/** The handle over a sandbox, once `startSandbox` has run. */
const makeHandle = (
  { bridge, sandboxId, exec }: Sandbox,
  unregisterShutdown: () => void,
): IsolatedSandboxHandle => {
  const run = async (command: string): Promise<void> => {
    const result = await exec(command, { cwd: "/" });
    if (result.exitCode !== 0) {
      throw new Error(
        `cloudflare(): \`${command}\` exited with ${String(result.exitCode)}: ${result.stderr.trim()}`,
      );
    }
  };
  const files = { bridge, sandboxId, run };
  return {
    worktreePath: WORKTREE_PATH,
    sandboxId,
    exec,
    copyIn: makeCopyIn(files),
    copyFileOut: makeCopyFileOut(files),
    close: async () => {
      await destroy(bridge, sandboxId);
      // Only once the destroy went through: if it threw, the exit teardown tries again.
      unregisterShutdown();
    },
  };
};

/**
 * Returns an isolated sandbox provider that runs each sandbox as a Cloudflare Sandbox, through the Sandcastle bridge Worker.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-cloudflare#cloudflare}
 */
export const cloudflare = (
  options?: CloudflareOptions,
): IsolatedSandboxProvider =>
  createIsolatedSandboxProvider({
    name: "cloudflare",
    env: options?.env,
    create: async ({ env }): Promise<IsolatedSandboxHandle> => {
      const bridge = await resolveBridge(options ?? {});
      const sandboxId = `sandcastle-${randomUUID()}`;
      // Registered before the create request, so an interrupt while it is in
      // flight still destroys the sandbox.
      const unregister = registerSandboxDeletion(
        bridge.url,
        bridge.token,
        sandboxId,
      );
      const exec = makeExec({
        bridge,
        sandboxId,
        worktreePath: WORKTREE_PATH,
        env,
        maxTail: options?.maxOutputTailChars ?? MAX_TAIL_CHARS,
      });
      try {
        const sandbox: Sandbox = { bridge, sandboxId, exec };
        await startSandbox(sandbox, options);
        return makeHandle(sandbox, unregister);
      } catch (error) {
        // No handle exists yet, so nothing else could destroy the sandbox.
        await destroy(bridge, sandboxId).catch(() => undefined);
        unregister();
        throw error;
      }
    },
  });
