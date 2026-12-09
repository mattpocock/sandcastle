import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";

// cloudflare() runs against a fake Sandcastle bridge: a real HTTP server on
// localhost that speaks the bridge's protocol. It creates and destroys
// sandboxes, stores the files PUT to it, and runs each command by asking
// `api.run`, then streams its stdout as NDJSON events from the requested byte
// offset, one chunk per turn of the event loop, and the exit last. With
// `api.dropAfter` set, the first events connection of a command closes after
// that many chunks without an exit, as a dropped connection does.

interface Outcome {
  readonly stdout?: readonly (string | Buffer)[];
  readonly stderr?: string;
  readonly exitCode?: number;
  /** End with a `lost` event instead of an exit. */
  readonly lost?: boolean;
}

interface Exec {
  readonly command: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly root: boolean;
  readonly stdin: string | undefined;
  outcome?: Outcome;
  connections?: number;
}

/** Close a command's first events connection after this many chunks. */
let dropAfter: number | undefined;

const TOKEN = "tok-bridge-secret";

const api = {
  tokens: new Array<string>(),
  created: new Array<string>(),
  createBodies: new Array<unknown>(),
  live: new Set<string>(),
  deleted: new Array<string>(),
  execs: new Map<string, Exec>(),
  /** The `offset` query of each events connection, in order. */
  eventOffsets: new Array<number>(),
  files: new Map<string, Buffer>(),
  protocol: 1,
  createFails: false,
  run: (_exec: Exec): Outcome => ({ exitCode: 0 }),
  /** Called before each chunk goes out; the next chunk waits for what it returns. */
  onChunk: (_chunk: string | Buffer): Promise<void> | undefined => undefined,
};

const ExecBody = z.object({
  command: z.string(),
  cwd: z.string(),
  env: z.record(z.string(), z.string()),
  root: z.boolean(),
  stdin: z.string().optional(),
});

const readBody = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req)
    chunks.push(Buffer.from(z.instanceof(Uint8Array).parse(chunk)));
  return Buffer.concat(chunks);
};

const send = async (
  res: ServerResponse,
  status: number,
  body?: unknown,
): Promise<void> => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(body === undefined ? undefined : JSON.stringify(body));
};

const readJson = async (req: IncomingMessage): Promise<unknown> => {
  const raw = await readBody(req);
  return JSON.parse(raw.toString());
};

const nextTurn = async (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

interface Stream {
  readonly res: ServerResponse;
  readonly offset: number;
  /** Close the connection after this many chunks, or never. */
  readonly dropAt: number | undefined;
}

/** Send the chunks past the stream's offset, one per turn; false if dropped. */
/**
 * Records each chunk sent and each line received. A chunk that ends a line
 * holds the next one back until onLine has that line, so the order proves
 * streaming however slow the machine is.
 */
const lineGated = (events: string[]) => {
  const lines = new EventTarget();
  return {
    onChunk: (chunk: string | Buffer): Promise<void> | undefined => {
      events.push(`chunk ${JSON.stringify(chunk)}`);
      return String(chunk).includes("\n")
        ? once(lines, "line").then(() => undefined)
        : undefined;
    },
    onLine: (line: string): void => {
      events.push(`line ${line}`);
      lines.dispatchEvent(new Event("line"));
    },
  };
};

const sendChunks = async (
  stream: Stream,
  chunks: readonly (string | Buffer)[],
  sent: { position: number; count: number },
): Promise<boolean> => {
  const [chunk, ...rest] = chunks;
  if (chunk === undefined) return true;
  const bytes = Buffer.from(chunk);
  const position = sent.position + bytes.length;
  if (position > stream.offset) {
    if (sent.count === stream.dropAt) {
      stream.res.destroy();
      return false;
    }
    const gate = api.onChunk(chunk);
    const data = bytes.toString("base64");
    stream.res.write(
      `${JSON.stringify({ type: "stdout", offset: position, data })}\n`,
    );
    await (gate ?? nextTurn());
  }
  const count = sent.count + (position > stream.offset ? 1 : 0);
  return sendChunks(stream, rest, { position, count });
};

const streamEvents = async (
  res: ServerResponse,
  exec: Exec,
  offset: number,
): Promise<void> => {
  api.eventOffsets.push(offset);
  const outcome = exec.outcome ?? api.run(exec);
  exec.outcome = outcome;
  exec.connections = (exec.connections ?? 0) + 1;
  res.writeHead(200, { "Content-Type": "application/x-ndjson" });
  const dropAt = exec.connections === 1 ? dropAfter : undefined;
  const stream: Stream = { res, offset, dropAt };
  const whole = await sendChunks(stream, outcome.stdout ?? [], {
    position: 0,
    count: 0,
  });
  if (!whole) return;
  res.write(`${JSON.stringify({ type: "heartbeat" })}\n`);
  const last =
    outcome.lost === true
      ? { type: "lost" }
      : {
          type: "exit",
          exitCode: outcome.exitCode ?? 0,
          stderr: outcome.stderr ?? "",
        };
  res.end(`${JSON.stringify(last)}\n`);
};

const sandboxRoute = async (
  req: IncomingMessage,
  res: ServerResponse,
  id: string,
): Promise<void> => {
  if (req.method === "POST") {
    api.created.push(id);
    api.createBodies.push(await readJson(req));
    if (api.createFails) return send(res, 500, { error: "no capacity" });
    api.live.add(id);
    return send(res, 201, { id, protocol: api.protocol });
  }
  if (req.method === "DELETE") {
    api.deleted.push(id);
    api.live.delete(id);
    return send(res, 204);
  }
  return send(res, 405, { error: "method" });
};

const serve = async (
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  api.tokens.push(req.headers.authorization ?? "");
  if (req.headers.authorization !== `Bearer ${TOKEN}`)
    return send(res, 401, { error: "missing or wrong bearer token" });
  const url = new URL(req.url ?? "/", "http://localhost");
  const [id = "", kind, execId] = url.pathname.split("/").slice(3);
  if (kind === undefined) return sandboxRoute(req, res, id);
  if (!api.live.has(id))
    return send(res, 409, { error: `sandbox ${id} is not running` });
  if (kind === "exec" && execId === undefined) {
    const body = ExecBody.parse(await readJson(req));
    const newId = `00000000-0000-0000-0000-${String(api.execs.size).padStart(12, "0")}`;
    api.execs.set(newId, { ...body, stdin: body.stdin });
    return send(res, 201, { execId: newId });
  }
  if (kind === "exec") {
    const exec = api.execs.get(execId ?? "");
    if (exec === undefined) return send(res, 404, { error: "no such exec" });
    return streamEvents(res, exec, Number(url.searchParams.get("offset")));
  }
  const path = url.searchParams.get("path") ?? "";
  if (req.method === "PUT") {
    api.files.set(path, await readBody(req));
    return send(res, 204);
  }
  const file = api.files.get(path);
  if (file === undefined)
    return send(res, 404, {
      error: `readFile '${path}': No such file or directory`,
    });
  res.writeHead(200);
  res.end(file);
};

let server: Server;
let bridgeUrl = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    serve(req, res).catch(async (error: unknown) => {
      await send(res, 500, { error: String(error) });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  bridgeUrl = `http://127.0.0.1:${String(typeof address === "object" && address !== null ? address.port : 0)}`;
});

beforeEach(() => {
  api.tokens.length = 0;
  api.created.length = 0;
  api.createBodies.length = 0;
  api.live.clear();
  api.deleted.length = 0;
  api.execs.clear();
  api.eventOffsets.length = 0;
  api.files.clear();
  api.protocol = 1;
  api.createFails = false;
  dropAfter = undefined;
  api.run = () => ({ exitCode: 0 });
  api.onChunk = () => undefined;
  vi.stubEnv("CLOUDFLARE_SANDBOX_URL", "");
  vi.stubEnv("CLOUDFLARE_SANDBOX_TOKEN", "");
  return () => {
    vi.unstubAllEnvs();
  };
});

afterAll(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

const create = async (env: Record<string, string> = {}, options = {}) =>
  cloudflare({ url: bridgeUrl, token: TOKEN, ...options }).create({ env });

const execList = (): Exec[] => [...api.execs.values()];

describe("cloudflare() lifecycle", () => {
  it("creates a sandbox with its worktree under the agent's home, and destroys it on close", async () => {
    const handle = await create();

    expect(handle.worktreePath).toBe("/home/agent/workspace");
    expect(handle.sandboxId).toMatch(/^sandcastle-[\da-f-]{36}$/u);
    expect(api.created).toStrictEqual([handle.sandboxId]);
    expect(execList()[0]).toMatchObject({
      command: "mkdir -p /home/agent/workspace",
      cwd: "/",
    });

    await handle.close();
    expect(api.deleted).toStrictEqual([handle.sandboxId]);
    expect([...api.live]).toStrictEqual([]);
  });

  it("sends the instance type and inactivity timeout to the bridge", async () => {
    const handle = await create(
      {},
      { instance: "standard-2", inactivityTimeoutMs: 120_000 },
    );
    await handle.close();

    expect(api.createBodies).toStrictEqual([
      { instance: "standard-2", inactivityTimeoutMs: 120_000 },
    ]);
  });

  it("reads the URL and token from CLOUDFLARE_SANDBOX_URL and CLOUDFLARE_SANDBOX_TOKEN", async () => {
    vi.stubEnv("CLOUDFLARE_SANDBOX_URL", bridgeUrl);
    vi.stubEnv("CLOUDFLARE_SANDBOX_TOKEN", TOKEN);

    const handle = await cloudflare().create({ env: {} });
    await handle.close();

    expect(new Set(api.tokens)).toStrictEqual(new Set([`Bearer ${TOKEN}`]));
  });

  it("fails before creating anything when the URL or token is missing", async () => {
    await expect(
      cloudflare({ token: TOKEN }).create({ env: {} }),
    ).rejects.toThrow(
      "cloudflare(): no bridge URL. Set CLOUDFLARE_SANDBOX_URL, or pass the url option.",
    );
    await expect(
      cloudflare({ url: bridgeUrl }).create({ env: {} }),
    ).rejects.toThrow(
      "cloudflare(): no bridge token. Set CLOUDFLARE_SANDBOX_TOKEN, or pass the token option.",
    );
    expect(api.created).toStrictEqual([]);
  });

  it("names the bridge's error, never the token, when the token is wrong", async () => {
    const rejection: unknown = await cloudflare({
      url: bridgeUrl,
      token: "wrong-token",
    })
      .create({ env: {} })
      .catch((error: unknown) => error);

    const error = z.instanceof(Error).parse(rejection);
    expect(error.message).toBe(
      "cloudflare(): creating a sandbox failed: HTTP 401: missing or wrong bearer token",
    );
    expect(`${error.message}${String(error.stack)}`).not.toContain(
      "wrong-token",
    );
  });

  it("destroys the sandbox and rethrows when creating it fails", async () => {
    api.createFails = true;

    await expect(create()).rejects.toThrow(
      "cloudflare(): creating a sandbox failed: HTTP 500: no capacity",
    );
    expect(api.deleted).toStrictEqual(api.created);
  });

  it("destroys the sandbox when the bridge speaks another protocol", async () => {
    api.protocol = 2;

    await expect(create()).rejects.toThrow(
      "cloudflare(): the bridge speaks protocol 2, but this Sandcastle needs 1. Redeploy the bridge from this Sandcastle version.",
    );
    expect(api.deleted).toStrictEqual(api.created);
  });

  it("destroys the sandbox and rethrows when the worktree folder can't be made", async () => {
    api.run = () => ({ exitCode: 1, stderr: "mkdir: Permission denied\n" });

    await expect(create()).rejects.toThrow(
      "cloudflare(): could not create /home/agent/workspace: mkdir: Permission denied",
    );
    expect(api.deleted).toStrictEqual(api.created);
  });
});

describe("cloudflare() exec", () => {
  it("streams stdout lines as they arrive, including a last line with no newline", async () => {
    const handle = await create();
    const events: string[] = [];
    const gated = lineGated(events);
    api.onChunk = gated.onChunk;
    api.run = () => ({
      stdout: ["one\ntw", "o\n", "tail"],
      stderr: "warn",
      exitCode: 0,
    });

    const result = await handle.exec("agent", {
      onLine: gated.onLine,
    });
    await handle.close();

    expect(events).toStrictEqual([
      String.raw`chunk "one\ntw"`,
      "line one",
      String.raw`chunk "o\n"`,
      "line two",
      'chunk "tail"',
      "line tail",
    ]);
    expect(result).toStrictEqual({
      stdout: "one\ntwo\ntail",
      stderr: "warn",
      exitCode: 0,
    });
  });

  it("returns the whole stdout, stderr and exit code when not streamed", async () => {
    const handle = await create();
    api.run = () => ({
      stdout: ["a\n", "b"],
      stderr: "ls: nope\n",
      exitCode: 2,
    });

    const result = await handle.exec("ls nope");
    await handle.close();

    expect(result).toStrictEqual({
      stdout: "a\nb",
      stderr: "ls: nope\n",
      exitCode: 2,
    });
  });

  it("bounds a streamed exec's stdout tail", async () => {
    const handle = await create({}, { maxOutputTailChars: 5 });
    api.run = () => ({ stdout: ["111\n222\n333\n"], exitCode: 0 });

    const result = await handle.exec("x", { onLine: () => undefined });
    await handle.close();

    expect(result.stdout).toBe("333");
  });

  it("decodes a character split across two chunks", async () => {
    const handle = await create();
    const bytes = Buffer.from("café\n");
    // "é" is two bytes; the first chunk ends between them.
    api.run = () => ({
      stdout: [bytes.subarray(0, 4), bytes.subarray(4)],
      exitCode: 0,
    });
    const lines: string[] = [];

    await handle.exec("x", {
      onLine: (line) => {
        lines.push(line);
      },
    });
    await handle.close();

    expect(lines).toStrictEqual(["café"]);
  });

  it("reconnects from the byte offset it reached when the stream drops, repeating no line", async () => {
    const handle = await create();
    dropAfter = 2;
    api.run = () => ({ stdout: ["l1\n", "l2\n", "l3\n", "l4\n"], exitCode: 0 });
    const lines: string[] = [];

    const result = await handle.exec("long", {
      onLine: (line) => {
        lines.push(line);
      },
    });
    await handle.close();

    expect(lines).toStrictEqual(["l1", "l2", "l3", "l4"]);
    expect(result.stdout).toBe("l1\nl2\nl3\nl4");
    // mkdir's connection, then the dropped one, then the reconnect at byte 6.
    expect(api.eventOffsets).toStrictEqual([0, 0, 6]);
  });

  it("sends stdin, cwd, the sandbox env and sudo as root to the bridge", async () => {
    const handle = await create({ PROBE: "probe=ok" });

    await handle.exec("cat", { stdin: "s-one\ns-two" });
    await handle.exec("pwd", { cwd: "/tmp", sudo: true });
    await handle.close();

    expect(execList().slice(1)).toStrictEqual([
      {
        command: "cat",
        cwd: "/home/agent/workspace",
        env: { PROBE: "probe=ok" },
        root: false,
        stdin: "s-one\ns-two",
        outcome: { exitCode: 0 },
        connections: 1,
      },
      {
        command: "pwd",
        cwd: "/tmp",
        env: { PROBE: "probe=ok" },
        root: true,
        stdin: undefined,
        outcome: { exitCode: 0 },
        connections: 1,
      },
    ]);
  });

  it("fails when the bridge lost the command", async () => {
    const handle = await create();
    api.run = () => ({ stdout: ["partial"], lost: true });

    await expect(handle.exec("long-run")).rejects.toThrow(
      "cloudflare(): the command was lost: it ended without an exit code (did the Container stop?)",
    );
    await handle.close();
  });

  it("fails, naming the bridge's error, when the sandbox has stopped", async () => {
    const handle = await create();
    api.live.clear();

    await expect(handle.exec("ls")).rejects.toThrow(
      `cloudflare(): starting \`ls\` failed: HTTP 409: sandbox ${String(handle.sandboxId)} is not running`,
    );
    await handle.close();
  });
});

describe("cloudflare() file copy", () => {
  it("copies a file in with its mode, a directory in as a tarball, and a file out", async () => {
    const host = await mkdtemp(join(tmpdir(), "cloudflare-copy-"));
    await writeFile(join(host, "run.sh"), "echo hi", { mode: 0o755 });
    await mkdir(join(host, "dir", "nested"), { recursive: true });
    await writeFile(join(host, "dir", "nested", "deep.txt"), "deep");
    const handle = await create();

    await handle.copyIn(join(host, "run.sh"), "/tmp/run.sh");
    await handle.copyIn(join(host, "dir"), "/home/agent/workspace/d");
    api.files.set("/tmp/out.patch", Buffer.from("patch-bytes"));
    await handle.copyFileOut("/tmp/out.patch", join(host, "out", "p.patch"));
    await handle.close();

    expect(api.files.get("/tmp/run.sh")?.toString()).toBe("echo hi");
    const commands = execList().map((exec) => exec.command);
    // The host's mode, which Windows can't set to 755.
    const { mode } = await stat(join(host, "run.sh"));
    expect(commands[1]).toBe(
      `chmod ${(mode % 0o1000).toString(8)} '/tmp/run.sh'`,
    );
    const tarball = [...api.files.keys()].find((path) =>
      path.endsWith(".tar.gz"),
    );
    expect(tarball).toMatch(/^\/tmp\/sandcastle-copyin-[\da-f-]+\.tar\.gz$/u);
    expect(api.files.get(String(tarball))?.subarray(0, 2)).toStrictEqual(
      Buffer.from([0x1f, 0x8b]),
    );
    expect(commands[2]).toBe(
      `mkdir -p '/home/agent/workspace/d' && tar -xzf '${String(tarball)}' -C '/home/agent/workspace/d'; s=$?; rm -f '${String(tarball)}'; exit $s`,
    );
    await expect(readFile(join(host, "out", "p.patch"), "utf8")).resolves.toBe(
      "patch-bytes",
    );
  });

  it("rejects copying out a file the sandbox doesn't have", async () => {
    const host = await mkdtemp(join(tmpdir(), "cloudflare-copy-"));
    const handle = await create();

    await expect(handle.copyFileOut("/nope", join(host, "x"))).rejects.toThrow(
      "cloudflare(): copying /nope out failed: HTTP 404: readFile '/nope': No such file or directory",
    );
    await handle.close();
    await expect(stat(join(host, "x"))).rejects.toThrow("ENOENT");
  });
});
