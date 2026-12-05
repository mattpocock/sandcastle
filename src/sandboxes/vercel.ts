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
import type { Sandbox as SandboxInstance } from "@vercel/sandbox";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import {
  assertNoRemovedVercelOptions,
  toCreateParams,
} from "./vercelOptions.js";
import type { VercelOptions } from "./vercelOptions.js";
import { execBuffered, execStreamed, withStdin } from "./vercelExec.js";
import type { RunCommandParams } from "./vercelExec.js";

export type { VercelCreateOptions, VercelOptions } from "./vercelOptions.js";

/** Worktree path inside the Vercel sandbox. */
const VERCEL_REPO_PATH = "/vercel/sandbox/workspace";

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
  sandboxId: sandbox.name,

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
 * Create a Vercel isolated sandbox provider.
 *
 * The returned provider creates Vercel Firecracker microVM sandboxes via
 * the `@vercel/sandbox` SDK. Each sandbox is ephemeral — one sandbox per run.
 *
 * Requires `@vercel/sandbox` 3.8.0 or later (3.x or 4.x) to be installed as
 * a peer dependency.
 *
 * Throws at construction when the removed `template` or `timeoutMs` option is
 * set (the types no longer have them), naming the SDK param to use instead.
 */
export const vercel = (options?: VercelOptions): IsolatedSandboxProvider => {
  assertNoRemovedVercelOptions(options);
  return createIsolatedSandboxProvider({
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
};
