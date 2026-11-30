/**
 * Vercel isolated sandbox provider — wraps `@vercel/sandbox` into a SandboxProvider.
 *
 * Usage:
 *   import { vercel } from "sandcastle/sandboxes/vercel";
 *   await run({ agent: claudeCode("claude-opus-4-8"), sandbox: vercel() });
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, unlink, writeFile, mkdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createIsolatedSandboxProvider } from "../SandboxProvider.js";
import type {
  ExecResult,
  IsolatedSandboxHandle,
  IsolatedSandboxProvider,
} from "../SandboxProvider.js";
import type { SandboxInstance } from "@vercel/sandbox";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { resolveVercelAuth } from "./vercelAuth.js";
import { execBuffered, execStreamed, withStdin } from "./vercelExec.js";
import type { RunCommandParams } from "./vercelExec.js";

/** Worktree path inside the Vercel sandbox. */
const VERCEL_REPO_PATH = "/vercel/sandbox/workspace";

/**
 * The options of `vercel()`, which include the `@vercel/sandbox` SDK's `Sandbox.create()` options.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-vercel#verceloptions}
 */
export interface VercelOptions {
  /** The Vercel access token, from `VERCEL_TOKEN` by default. */
  readonly token?: string;

  // ---- Pass-through @vercel/sandbox Sandbox.create() options ----

  /** What the sandbox starts from, a git repo, a tarball or a snapshot, or nothing by default. */
  readonly source?:
    | {
        type: "git";
        url: string;
        depth?: number;
        revision?: string;
        username?: string;
        password?: string;
      }
    | {
        type: "tarball";
        url: string;
      }
    | {
        type: "snapshot";
        snapshotId: string;
      };

  /** Up to 4 ports to expose from the sandbox. */
  readonly ports?: number[];

  /** How long the sandbox lives, in milliseconds. */
  readonly timeout?: number;

  /** The vCPUs to allocate, each with 2048 MB of memory. */
  readonly resources?: {
    vcpus: number;
  };

  /** The sandbox image, such as `"node24"`, or by default Vercel's image that ships agent CLIs. */
  readonly runtime?: string;

  /** The sandbox's network policy, full internet access by default. */
  readonly networkPolicy?: Record<string, unknown>;

  /** The Vercel project the sandboxes belong to, from `VERCEL_PROJECT_ID` when a token is set. */
  readonly projectId?: string;

  /** The Vercel team the sandboxes belong to, from `VERCEL_TEAM_ID` when a token is set. */
  readonly teamId?: string;

  /** Another name for `timeout`. */
  readonly timeoutMs?: number;

  /** Another name for `runtime`. */
  readonly template?: string;

  /** Whether Vercel keeps the sandbox's filesystem when it stops, `false` by default. */
  readonly persistent?: boolean;

  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;

  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
}

/**
 * Run the setup of a sandbox that `create()` has just made. If it fails, stop
 * the sandbox before rethrowing: no handle exists yet, so neither Sandcastle's
 * teardown nor `close()` can reach it, and it would run until Vercel's
 * timeout.
 */
const setUpOrStop = async (
  sandbox: { stop: () => Promise<unknown> },
  setUp: () => Promise<void>,
): Promise<void> => {
  try {
    await setUp();
  } catch (error) {
    try {
      await sandbox.stop();
    } catch {
      // Report the setup error, which says why create() failed.
    }
    throw error;
  }
};

/** The `Sandbox.create` params: SDK pass-through options, env and auth. */
const toCreateParams = (
  options: VercelOptions | undefined,
  env: Record<string, string>,
): Record<string, unknown> => {
  const o = options ?? {};
  const passThrough: Record<string, unknown> = {
    source: o.source,
    ports: o.ports,
    resources: o.resources,
    networkPolicy: o.networkPolicy,
    // runtime takes precedence over the template convenience alias
    runtime: o.runtime ?? o.template,
    // prefer explicit timeout, fall back to the timeoutMs alias
    timeout: o.timeout ?? o.timeoutMs,
    // Vercel defaults to persistent, which snapshots the sandbox on stop().
    persistent: o.persistent ?? false,
  };
  return {
    // An unset option (or an empty runtime) is left out for the SDK default.
    ...Object.fromEntries(
      Object.entries(passThrough).filter(
        ([, value]) => value !== undefined && value !== "",
      ),
    ),
    env,
    ...resolveVercelAuth(options),
  };
};

/** Pack `dir` into a gzipped tarball at `archive` on the host. */
const tarDirectory = async (archive: string, dir: string): Promise<void> => {
  const tar = spawn("tar", ["-czf", archive, "-C", dir, "."], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  tar.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  await once(tar, "close");
  if (tar.exitCode !== 0) {
    throw new Error(
      `tar exited with ${String(tar.exitCode)}: ${stderr.trim()}`,
    );
  }
};

/** Copy a host directory in as a tarball, unpacked at `sandboxPath`. */
const copyDirIn = async (
  sandbox: SandboxInstance,
  hostPath: string,
  sandboxPath: string,
): Promise<void> => {
  const tarPath = join(tmpdir(), `sandcastle-copyin-${Date.now()}.tar.gz`);
  await tarDirectory(tarPath, hostPath);
  try {
    const tarContent = await readFile(tarPath);
    const sandboxTarPath = `/tmp/sandcastle-copyin-${Date.now()}.tar.gz`;
    await sandbox.writeFiles([{ path: sandboxTarPath, content: tarContent }]);
    await sandbox.runCommand({
      cmd: "sh",
      args: [
        "-c",
        `mkdir -p "${sandboxPath}" && tar -xzf "${sandboxTarPath}" -C "${sandboxPath}" && rm -f "${sandboxTarPath}"`,
      ],
    });
  } finally {
    await unlink(tarPath).catch(() => undefined);
  }
};

/**
 * Create the worktree folder with its parents: Vercel's default image has no
 * /vercel/sandbox (its user's home is /vercel), and `mkDir` isn't recursive.
 */
const makeWorktreeDir = async (sandbox: SandboxInstance): Promise<void> => {
  const mkdirResult = await sandbox.runCommand({
    cmd: "mkdir",
    args: ["-p", VERCEL_REPO_PATH],
  });
  if (mkdirResult.exitCode !== 0) {
    const stderr = await mkdirResult.stderr();
    throw new Error(
      `vercel(): could not create ${VERCEL_REPO_PATH}: ${stderr.trim()}`,
    );
  }
};

/** The Sandcastle handle over a Vercel sandbox whose worktree folder exists. */
const makeHandle = (
  sandbox: SandboxInstance,
  maxOutputTailChars: number,
): IsolatedSandboxHandle => ({
  worktreePath: VERCEL_REPO_PATH,
  // `@vercel/sandbox` 2 renamed the sandbox's id from `sandboxId` to `name`.
  sandboxId: sandbox.name ?? sandbox.sandboxId,

  exec: async (command, opts): Promise<ExecResult> => {
    const params: RunCommandParams = {
      cmd: "sh",
      args: ["-c", await withStdin(sandbox, command, opts?.stdin)],
      cwd: opts?.cwd ?? VERCEL_REPO_PATH,
      ...(opts?.sudo === true ? { sudo: true } : {}),
    };
    return opts?.onLine
      ? execStreamed(sandbox, params, {
          onLine: opts.onLine,
          maxOutputTailChars,
        })
      : execBuffered(sandbox, params);
  },

  copyIn: async (hostPath, sandboxPath): Promise<void> => {
    const info = await stat(hostPath);
    if (info.isDirectory()) {
      await copyDirIn(sandbox, hostPath, sandboxPath);
    } else {
      const content = await readFile(hostPath);
      await sandbox.writeFiles([{ path: sandboxPath, content }]);
    }
  },

  copyFileOut: async (sandboxPath, hostPath): Promise<void> => {
    const buffer = await sandbox.readFileToBuffer({ path: sandboxPath });
    if (!buffer) {
      throw new Error(`File not found in Vercel sandbox: ${sandboxPath}`);
    }
    await mkdir(dirname(hostPath), { recursive: true });
    await writeFile(hostPath, buffer);
  },

  close: async (): Promise<void> => {
    await sandbox.stop();
  },
});

/**
 * Returns an isolated sandbox provider that runs the agent in a Vercel Sandbox, a Firecracker microVM.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-vercel#vercel}
 */
export const vercel = (options?: VercelOptions): IsolatedSandboxProvider =>
  createIsolatedSandboxProvider({
    name: "vercel",
    env: options?.env,
    create: async (createOptions): Promise<IsolatedSandboxHandle> => {
      // Dynamic import so the peer dependency is only loaded at runtime
      const { Sandbox } = await import("@vercel/sandbox");
      const sandbox = await Sandbox.create(
        toCreateParams(options, createOptions.env),
      );
      await setUpOrStop(sandbox, async () => makeWorktreeDir(sandbox));
      return makeHandle(sandbox, options?.maxOutputTailChars ?? MAX_TAIL_CHARS);
    },
  });
