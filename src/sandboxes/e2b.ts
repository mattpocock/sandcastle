/**
 * E2B isolated sandbox provider — wraps the `e2b` SDK into a SandboxProvider.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Sandbox, SandboxOpts } from "e2b";
import { createIsolatedSandboxProvider } from "../SandboxProvider.js";
import type {
  IsolatedSandboxHandle,
  IsolatedSandboxProvider,
} from "../SandboxProvider.js";
import { assertNoOwnedOptions } from "../agentConfigOwnedKeys.js";
import type { OwnedConfigKey } from "../agentConfigOwnedKeys.js";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { makeExec } from "./e2bExec.js";
import { makeCopyIn, runToEnd } from "./e2bFiles.js";
import { VERSION } from "../version.js";

/**
 * The options of `e2b()`, which include the E2B SDK's `Sandbox.create()` options except `envs` and `lifecycle`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-e2b#e2boptions}
 */
export interface E2BOptions extends Omit<SandboxOpts, "envs" | "lifecycle"> {
  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;

  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
}

const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

/** The `Sandbox.create()` options `E2BOptions` omits, because e2b() sets them. */
const E2B_OWNED: readonly OwnedConfigKey[] = [
  { path: ["envs"], use: "the `env` option" },
  {
    path: ["lifecycle"],
    use: "`timeoutMs` (the sandbox is always killed when it runs out, never paused)",
  },
];

/** Why a setup command failed: its stderr when it has one, else the error. */
const whyFailed = (error: unknown): string => {
  if (
    error instanceof Error &&
    "stderr" in error &&
    typeof error.stderr === "string" &&
    error.stderr.trim() !== ""
  ) {
    return error.stderr.trim();
  }
  return error instanceof Error ? error.message : String(error);
};

/**
 * Create `$HOME/workspace` and return its path. On failure, kill the sandbox:
 * no handle exists yet, so nothing else could reach it before its timeout.
 */
const prepareWorktree = async (sandbox: Sandbox): Promise<string> => {
  const mkdirCommand =
    'mkdir -p "$HOME/workspace" && cd "$HOME/workspace" && pwd';
  try {
    const out = await runToEnd(sandbox, mkdirCommand);
    return out.trim();
  } catch (error) {
    await sandbox.kill().catch(() => undefined);
    throw new Error(
      `e2b(): could not create $HOME/workspace: ${whyFailed(error)}`,
      { cause: error },
    );
  }
};

/**
 * Returns an isolated sandbox provider that runs the agent in an E2B sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-e2b#e2b}
 */
export const e2b = (options?: E2BOptions): IsolatedSandboxProvider => {
  assertNoOwnedOptions("e2b", options, E2B_OWNED);
  const {
    env,
    maxOutputTailChars: maxTail = MAX_TAIL_CHARS,
    apiKey,
    ...sdkOptions
  } = options ?? {};
  return createIsolatedSandboxProvider({
    name: "e2b",
    env,
    create: async (createOptions): Promise<IsolatedSandboxHandle> => {
      // Dynamic import so the peer dependency is only loaded at runtime
      const {
        Sandbox: E2BSandbox,
        CommandExitError: ExitError,
        ConnectionConfig,
      } = await import("e2b");
      // Name Sandcastle in the User-Agent of E2B API requests.
      ConnectionConfig.setIntegration(`ai-hero-sandcastle/${VERSION}`);
      const sandbox = await E2BSandbox.create({
        ...sdkOptions,
        // An empty key counts as unset, so the SDK reads E2B_API_KEY
        ...(apiKey === undefined || apiKey === "" ? {} : { apiKey }),
        timeoutMs: sdkOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        envs: createOptions.env,
        lifecycle: { onTimeout: "kill", autoResume: false },
      });
      const worktreePath = await prepareWorktree(sandbox);

      return {
        worktreePath,
        sandboxId: sandbox.sandboxId,
        exec: makeExec({ ExitError, sandbox, worktreePath, maxTail }),
        copyIn: makeCopyIn(sandbox),
        copyFileOut: async (sandboxPath, hostPath) => {
          const content = await sandbox.files.read(sandboxPath, {
            format: "bytes",
          });
          await mkdir(dirname(hostPath), { recursive: true });
          await writeFile(hostPath, content);
        },
        close: async () => {
          await sandbox.kill();
        },
      };
    },
  });
};
