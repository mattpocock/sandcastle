/**
 * Floo isolated sandbox provider — talks to Floo's sandbox API directly.
 *
 * Floo sandboxes are reached over HTTPS: one POST per call to
 * `https://api.getfloo.com/v1/sandbox/<call>`, signed in with a Floo API
 * key. A call's body is one line of JSON (its arguments) followed by the
 * bytes it carries, and the answer comes back in the same shape. This is
 * the wire protocol the `floo-sandbox` Python SDK speaks (wire version 1,
 * named by the `Floo-Sandbox-Wire` header); this provider implements the
 * subset Sandcastle needs: `app`, `image`, `create`, `run`, `output`,
 * `stdin`, `read`, `write`, `mkdir` and `terminate`.
 *
 * Usage:
 *   import { floo } from "@ai-hero/sandcastle/sandboxes/floo";
 *   await run({ agent: claudeCode("opus"), sandbox: floo() });
 */

import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative, sep } from "node:path";
import { createIsolatedSandboxProvider } from "../SandboxProvider.js";
import type {
  ExecResult,
  IsolatedSandboxHandle,
  IsolatedSandboxProvider,
} from "../SandboxProvider.js";
import { BoundedTail, MAX_TAIL_CHARS } from "../boundedTail.js";

/** Worktree path inside the Floo sandbox. */
const FLOO_REPO_PATH = "/workspace";

/** The Floo app sandboxes are created in, unless `appName` says otherwise. */
const DEFAULT_APP_NAME = "sandcastle";

/** The sandbox's lifetime unless `timeoutMs` says otherwise: one hour. */
const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;

/** How long one `output` call waits for more of a command's output. */
const OUTPUT_WAIT_SECONDS = 20;

/** The wire protocol version this provider speaks, as the Python SDK does. */
const WIRE_VERSION = "1";

/**
 * The Dockerfile of the default image: Node LTS with git, plus the Claude
 * Code CLI, mirroring the Modal provider's default image. Floo builds the
 * image the first time a sandbox is created on it.
 */
const DEFAULT_DOCKERFILE = [
  "FROM node:24-bookworm",
  "RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*",
  "RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force",
].join("\n");

/**
 * The options of `floo()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-floo#floooptions}
 */
export interface FlooOptions {
  /** The Floo API key, from `FLOO_KEY` (or `FLOO_API_KEY`) by default. */
  readonly apiKey?: string;

  /** The Floo API base URL, `https://api.getfloo.com` by default. */
  readonly apiUrl?: string;

  /** The Floo org id to act in, sent as `X-Floo-Org-Id` when set. */
  readonly orgId?: string;

  /** The Floo app the sandboxes belong to, `"sandcastle"` by default. */
  readonly appName?: string;

  /**
   * The Dockerfile text the sandbox's image is built from, the default
   * image (Node LTS, git, Claude Code) by default. Ignored when `imageId`
   * is set. For an agent other than Claude Code, give a Dockerfile that
   * installs its CLI.
   */
  readonly dockerfile?: string;

  /** The id of an existing Floo snapshot image to create sandboxes from. */
  readonly imageId?: string;

  /** The sandbox's lifetime in milliseconds, one hour by default. */
  readonly timeoutMs?: number;

  /** Environment variables for the sandbox, merged at launch with the agent provider's env. */
  readonly env?: Record<string, string>;

  /** How many characters of each output stream an `exec` keeps for its `ExecResult`, 64 KiB by default. */
  readonly maxOutputTailChars?: number;
}

/** One Floo API call's answer: its JSON fields, and the bytes it carried. */
interface FlooAnswer {
  readonly fields: Record<string, unknown>;
  readonly payload: Buffer;
}

/** A minimal client for Floo's sandbox API, one HTTPS POST per call. */
class FlooClient {
  private readonly apiKey: string;
  private readonly apiUrl: string;
  private readonly orgId: string | undefined;

  constructor(options: FlooOptions | undefined) {
    const apiKey =
      options?.apiKey ?? process.env.FLOO_KEY ?? process.env.FLOO_API_KEY;
    if (apiKey === undefined || apiKey === "") {
      throw new Error(
        "floo(): no Floo API key: set the `apiKey` option or the FLOO_KEY environment variable",
      );
    }
    this.apiKey = apiKey;
    this.apiUrl = (options?.apiUrl ?? "https://api.getfloo.com").replace(
      /\/+$/,
      "",
    );
    this.orgId = options?.orgId ?? process.env.FLOO_ORG_ID;
  }

  /** Make one call and return its answer. Throws what the service raised. */
  async call(
    name: string,
    fields: Record<string, unknown>,
    payload: Buffer = Buffer.alloc(0),
  ): Promise<FlooAnswer> {
    const response = await fetch(`${this.apiUrl}/v1/sandbox/${name}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/octet-stream",
        "Floo-Sandbox-Wire": WIRE_VERSION,
        ...(this.orgId === undefined || this.orgId === ""
          ? {}
          : { "X-Floo-Org-Id": this.orgId }),
      },
      body: Buffer.concat([
        Buffer.from(`${JSON.stringify(fields)}\n`, "utf8"),
        payload,
      ]),
    });
    const body = Buffer.from(await response.arrayBuffer());
    const newline = body.indexOf(0x0a);
    let answerFields: Record<string, unknown> = {};
    let answerPayload = body;
    if (newline >= 0) {
      try {
        answerFields = JSON.parse(
          body.subarray(0, newline).toString("utf8"),
        ) as Record<string, unknown>;
        answerPayload = body.subarray(newline + 1);
      } catch {
        answerFields = {};
        answerPayload = body;
      }
    }
    const error = answerFields.error;
    if (typeof error === "object" && error !== null && "message" in error) {
      throw new Error(`floo(): ${String((error as { message: unknown }).message)}`);
    }
    if (!response.ok) {
      throw new Error(
        `floo(): the sandbox API answered ${response.status} for "${name}"`,
      );
    }
    return { fields: answerFields, payload: answerPayload };
  }
}

/** The chunks an `output`-shaped answer holds, split by file descriptor. */
const chunksOf = (
  answer: FlooAnswer,
): { descriptor: number; data: Buffer }[] => {
  const chunks = answer.fields.chunks;
  if (!Array.isArray(chunks)) {
    return [];
  }
  const out: { descriptor: number; data: Buffer }[] = [];
  let start = 0;
  for (const chunk of chunks) {
    if (
      Array.isArray(chunk) &&
      typeof chunk[0] === "number" &&
      typeof chunk[1] === "number"
    ) {
      out.push({
        descriptor: chunk[0],
        data: answer.payload.subarray(start, start + chunk[1]),
      });
      start += chunk[1];
    }
  }
  return out;
};

/** Accumulates one command's output: bounded tails, plus lines for `onLine`. */
class OutputCollector {
  private readonly stdoutTail: BoundedTail;
  private readonly stderrTail: BoundedTail;
  private readonly onLine: ((line: string) => void) | undefined;
  private partial = "";

  constructor(
    maxTail: number,
    onLine: ((line: string) => void) | undefined,
  ) {
    this.stdoutTail = new BoundedTail(maxTail, "\n");
    this.stderrTail = new BoundedTail(maxTail, "");
    this.onLine = onLine;
  }

  /** Take one chunk of a command's output, on the stream its descriptor names. */
  take(descriptor: number, data: Buffer): void {
    const text = data.toString("utf8");
    if (descriptor === 2) {
      this.stderrTail.push(text);
      return;
    }
    if (this.onLine === undefined) {
      this.stdoutTail.push(text);
      return;
    }
    const lines = (this.partial + text).split("\n");
    this.partial = lines.pop() ?? "";
    for (const line of lines) {
      this.stdoutTail.push(line);
      this.onLine(line);
    }
  }

  /** The command's result, flushing a last line with no trailing newline. */
  finish(exitCode: number): ExecResult {
    if (this.partial !== "") {
      this.stdoutTail.push(this.partial);
      this.onLine?.(this.partial);
      this.partial = "";
    }
    return {
      stdout: this.stdoutTail.toString(),
      stderr: this.stderrTail.toString(),
      exitCode,
    };
  }
}

/** Every file under a host directory, recursively. */
const listFiles = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name));
};

/** The Sandcastle handle over one running Floo sandbox. */
const makeHandle = (
  client: FlooClient,
  sandboxId: string,
  maxTail: number,
): IsolatedSandboxHandle => {
  const exec: IsolatedSandboxHandle["exec"] = async (command, opts) => {
    const started = await client.call("run", {
      sandbox_id: sandboxId,
      args: ["sh", "-c", command],
      workdir: opts?.cwd ?? FLOO_REPO_PATH,
      env: {},
    });
    const processId = started.fields.process_id;
    if (typeof processId !== "string") {
      throw new Error("floo(): the sandbox API started no process");
    }
    if (opts?.stdin !== undefined) {
      if (opts.stdin !== "") {
        await client
          .call(
            "stdin",
            { sandbox_id: sandboxId, process_id: processId, end: false },
            Buffer.from(opts.stdin, "utf8"),
          )
          .catch(() => undefined);
      }
      await client
        .call("stdin", {
          sandbox_id: sandboxId,
          process_id: processId,
          end: true,
        })
        .catch(() => undefined);
    }
    const collector = new OutputCollector(maxTail, opts?.onLine);
    let answer = started;
    let taken = 0;
    for (;;) {
      for (const chunk of chunksOf(answer)) {
        collector.take(chunk.descriptor, chunk.data);
        taken += 1;
      }
      if (answer.fields.ended === true) {
        const code = answer.fields.returncode;
        return collector.finish(typeof code === "number" ? code : 0);
      }
      answer = await client.call("output", {
        sandbox_id: sandboxId,
        process_id: processId,
        after: taken,
        seconds: OUTPUT_WAIT_SECONDS,
      });
    }
  };

  return {
    worktreePath: FLOO_REPO_PATH,
    sandboxId,

    // Commands already run as root, so `sudo` needs nothing more.
    exec,

    copyIn: async (hostPath, sandboxPath) => {
      const info = await stat(hostPath);
      if (!info.isDirectory()) {
        await client.call(
          "write",
          {
            sandbox_id: sandboxId,
            path: sandboxPath,
            mode: info.mode % 0o1000,
          },
          await readFile(hostPath),
        );
        return;
      }
      await client.call("mkdir", {
        sandbox_id: sandboxId,
        path: sandboxPath,
        parents: true,
      });
      const files = await listFiles(hostPath);
      // One file at a time: each write is its own call to the sandbox API.
      await files.reduce(async (previous, file) => {
        await previous;
        const rel = relative(hostPath, file).split(sep).join("/");
        const fileInfo = await stat(file);
        await client.call(
          "write",
          {
            sandbox_id: sandboxId,
            path: posix.join(sandboxPath, rel),
            mode: fileInfo.mode % 0o1000,
          },
          await readFile(file),
        );
      }, Promise.resolve());
    },

    copyFileOut: async (sandboxPath, hostPath) => {
      const answer = await client.call("read", {
        sandbox_id: sandboxId,
        path: sandboxPath,
      });
      await mkdir(dirname(hostPath), { recursive: true });
      await writeFile(hostPath, answer.payload);
    },

    close: async () => {
      await client.call("terminate", { sandbox_id: sandboxId });
    },
  };
};

/**
 * Returns an isolated sandbox provider that runs the agent in a Floo sandbox.
 *
 * @see {@link https://www.aihero.dev/sandcastle/sandboxes-floo#floo}
 */
export const floo = (options?: FlooOptions): IsolatedSandboxProvider =>
  createIsolatedSandboxProvider({
    name: "floo",
    // Floo runs every command as root, where Claude Code refuses
    // --dangerously-skip-permissions unless it knows it is in a sandbox.
    env: { IS_SANDBOX: "1", ...options?.env },
    create: async (createOptions): Promise<IsolatedSandboxHandle> => {
      const client = new FlooClient(options);
      const app = await client.call("app", {
        name: options?.appName ?? DEFAULT_APP_NAME,
        create_if_missing: true,
      });
      const appId = app.fields.app_id;
      if (typeof appId !== "string") {
        throw new Error("floo(): the sandbox API returned no app id");
      }
      const imageFields: Record<string, unknown> = {};
      if (options?.imageId !== undefined && options.imageId !== "") {
        imageFields.image_id = options.imageId;
      } else {
        const dockerfile = options?.dockerfile ?? DEFAULT_DOCKERFILE;
        imageFields.dockerfile = dockerfile;
        // An image build takes minutes the first time; ask until it is built.
        for (;;) {
          const image = await client.call("image", {
            dockerfile,
            seconds: OUTPUT_WAIT_SECONDS,
          });
          if (image.fields.built === true) {
            break;
          }
        }
      }
      const created = await client.call("create", {
        app_id: appId,
        timeout: Math.round((options?.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000),
        env: createOptions.env,
        ...imageFields,
      });
      const sandboxId = created.fields.sandbox_id;
      if (typeof sandboxId !== "string") {
        throw new Error("floo(): the sandbox API returned no sandbox id");
      }
      try {
        await client.call("mkdir", {
          sandbox_id: sandboxId,
          path: FLOO_REPO_PATH,
          parents: true,
        });
      } catch (error) {
        await client
          .call("terminate", { sandbox_id: sandboxId })
          .catch(() => undefined);
        throw new Error(
          `floo(): could not create ${FLOO_REPO_PATH}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      return makeHandle(
        client,
        sandboxId,
        options?.maxOutputTailChars ?? MAX_TAIL_CHARS,
      );
    },
  });
