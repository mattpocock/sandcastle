/**
 * Modal isolated sandbox provider — wraps the `modal` SDK into a SandboxProvider.
 *
 * Usage:
 *   import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
 *   await run({ agent: claudeCode("opus"), sandbox: modal() });
 */

import { readdir, stat } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import { createIsolatedSandboxProvider } from "../SandboxProvider.js";
import type {
  ExecResult,
  IsolatedSandboxHandle,
  IsolatedSandboxProvider,
} from "../SandboxProvider.js";
import { assertNoOwnedOptions } from "../agentConfigOwnedKeys.js";
import type { OwnedConfigKey } from "../agentConfigOwnedKeys.js";
import { abortableInSandbox } from "./abortableExec.js";
import { MAX_TAIL_CHARS } from "../boundedTail.js";
import { collectBuffered, collectStreamed, feedStdin } from "./modalExec.js";
import type {
  Image,
  ModalClient,
  ModalClientParams,
  Sandbox,
  SandboxCreateParams,
} from "modal";

/** Worktree path inside the Modal sandbox. Its parent, `/`, is root's. */
const MODAL_REPO_PATH = "/workspace";

/** The Modal App sandboxes are created in, unless `appName` says otherwise. */
const DEFAULT_APP_NAME = "sandcastle";

/** The sandbox's lifetime unless `timeoutMs` says otherwise: one hour. */
const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;

/** The registry image the default image is built on: Node LTS, with git. */
const DEFAULT_BASE_IMAGE = "node:24-bookworm";

/** Installs Claude Code into the default image. */
const DEFAULT_IMAGE_COMMANDS = [
  "RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force",
];

/**
 * The options of `modal()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-modal#modaloptions}
 */
export interface ModalOptions {
  /** The Modal token id, from `MODAL_TOKEN_ID` or `~/.modal.toml` by default. */
  readonly tokenId?: string;

  /** The Modal token secret, from `MODAL_TOKEN_SECRET` or `~/.modal.toml` by default. */
  readonly tokenSecret?: string;

  /** The Modal environment to create sandboxes in, from `MODAL_ENVIRONMENT` or the profile by default. */
  readonly environment?: string;

  /** The Modal App the sandboxes belong to, `"sandcastle"` by default. */
  readonly appName?: string;

  /** A registry tag or a Modal `Image`, `node:24-bookworm` with Claude Code installed by default. */
  readonly image?: string | Image;

  /** The sandbox's lifetime in milliseconds, one hour by default. */
  readonly timeoutMs?: number;

  /**
   * Other `sandboxes.create()` options of the installed `modal` SDK, passed
   * through to Modal (`cpu`, `memoryMiB`, `regions`, `blockNetwork`, …).
   * Not `env`, which the `env` option sets, nor `timeoutMs`, which the
   * `timeoutMs` option above sets.
   */
  readonly create?: ModalCreateOptions;

  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;

  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
}

/**
 * The installed `modal` SDK's `sandboxes.create()` params, without the ones
 * `modal()` sets itself: `env` (sandbox env has one home, the `env` option)
 * and `timeoutMs` (the `timeoutMs` option).
 */
export type ModalCreateOptions = Omit<SandboxCreateParams, "timeoutMs" | "env">;

/** The `create` keys `ModalCreateOptions` omits, rejected at construction. */
const MODAL_OWNED: readonly OwnedConfigKey[] = [
  { path: ["create", "env"], use: "the `env` option" },
  { path: ["create", "timeoutMs"], use: "the `timeoutMs` option" },
];

/** The `ModalClient` params: only the connection options that are set. */
const toClientParams = (options: ModalOptions | undefined): ModalClientParams =>
  Object.fromEntries(
    Object.entries({
      tokenId: options?.tokenId,
      tokenSecret: options?.tokenSecret,
      environment: options?.environment,
    }).filter(([, value]) => value !== undefined && value !== ""),
  );

/** The image to create the sandbox from. */
const toImage = (
  client: ModalClient,
  image: string | Image | undefined,
): Image => {
  if (typeof image === "string" && image !== "") {
    return client.images.fromRegistry(image);
  }
  if (image !== undefined && typeof image !== "string") {
    return image;
  }
  return client.images
    .fromRegistry(DEFAULT_BASE_IMAGE)
    .dockerfileCommands(DEFAULT_IMAGE_COMMANDS);
};

/** Every file under a host directory, recursively. */
const listFiles = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name));
};

/** Copy a host file or directory into the sandbox. */
const copyIn = async (
  sandbox: Sandbox,
  hostPath: string,
  sandboxPath: string,
): Promise<void> => {
  const info = await stat(hostPath);
  if (!info.isDirectory()) {
    await sandbox.filesystem.copyFromLocal(hostPath, sandboxPath);
    return;
  }
  await sandbox.filesystem.makeDirectory(sandboxPath);
  const files = await listFiles(hostPath);
  // One file at a time: each copy is its own exec in the sandbox.
  await files.reduce(async (previous, file) => {
    await previous;
    const rel = relative(hostPath, file).split(sep).join("/");
    await sandbox.filesystem.copyFromLocal(file, posix.join(sandboxPath, rel));
  }, Promise.resolve());
};

/**
 * Create the worktree folder in a sandbox `create()` has just made. If that
 * fails, terminate the sandbox before rethrowing: no handle exists yet, so
 * neither Sandcastle's teardown nor `close()` can reach it, and it would run
 * until its timeout.
 */
const setUpOrTerminate = async (sandbox: Sandbox): Promise<void> => {
  try {
    await sandbox.filesystem.makeDirectory(MODAL_REPO_PATH);
  } catch (error) {
    await sandbox.terminate().catch(() => undefined);
    throw new Error(
      `modal(): could not create ${MODAL_REPO_PATH}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
};

/** How one command runs in the Modal sandbox. */
interface RunOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly onLine?: (line: string) => void;
}

/** The Sandcastle handle over a Modal sandbox whose worktree folder exists. */
const makeHandle = (
  client: ModalClient,
  sandbox: Sandbox,
  maxOutputTailChars: number,
): IsolatedSandboxHandle => ({
  worktreePath: MODAL_REPO_PATH,
  sandboxId: sandbox.sandboxId,

  // Commands already run as root, so `sudo` needs nothing more.
  exec: async (command, opts): Promise<ExecResult> => {
    const run = async (
      line: string,
      { env, stdin, onLine }: RunOptions,
    ): Promise<ExecResult> => {
      const proc = await sandbox.exec(["sh", "-c", line], {
        workdir: opts?.cwd ?? MODAL_REPO_PATH,
        ...(env === undefined ? {} : { env: { ...env } }),
      });
      await feedStdin(proc, stdin);
      return onLine
        ? collectStreamed(proc, onLine, maxOutputTailChars)
        : collectBuffered(proc);
    };
    return abortableInSandbox(command, opts ?? {}, {
      start: async (marked, env) =>
        run(marked, { env, stdin: opts?.stdin, onLine: opts?.onLine }),
      run: async (script) => run(script, {}),
    });
  },

  copyIn: async (hostPath, sandboxPath) =>
    copyIn(sandbox, hostPath, sandboxPath),

  copyFileOut: async (sandboxPath, hostPath) =>
    sandbox.filesystem.copyToLocal(sandboxPath, hostPath),

  close: async (): Promise<void> => {
    try {
      await sandbox.terminate();
    } finally {
      client.close();
    }
  },
});

/**
 * Returns an isolated sandbox provider that runs the agent in a Modal sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-modal#modal}
 */
export const modal = (options?: ModalOptions): IsolatedSandboxProvider => {
  assertNoOwnedOptions("modal", options, MODAL_OWNED);
  return createIsolatedSandboxProvider({
    name: "modal",
    // Modal runs every command as root, where Claude Code refuses
    // --dangerously-skip-permissions unless it knows it is in a sandbox.
    env: { IS_SANDBOX: "1", ...options?.env },
    create: async (createOptions): Promise<IsolatedSandboxHandle> => {
      // Dynamic import so the peer dependency is only loaded at runtime
      const { ModalClient } = await import("modal");
      const client = new ModalClient(toClientParams(options));
      try {
        const app = await client.apps.fromName(
          options?.appName ?? DEFAULT_APP_NAME,
          { createIfMissing: true },
        );
        const sandbox = await client.sandboxes.create(
          app,
          toImage(client, options?.image),
          {
            ...options?.create,
            timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            env: createOptions.env,
          },
        );
        await setUpOrTerminate(sandbox);
        return makeHandle(
          client,
          sandbox,
          options?.maxOutputTailChars ?? MAX_TAIL_CHARS,
        );
      } catch (error) {
        client.close();
        throw error;
      }
    },
  });
};
