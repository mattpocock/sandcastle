/**
 * The Durable Object behind each sandbox. Its name is the sandbox id, and it
 * owns one Container: it starts it, runs commands in it, moves files in and
 * out, and destroys it.
 */

import { Files, SandboxFileError } from "@cloudflare/sandbox";
import { DurableObject } from "cloudflare:workers";
import {
  SANDBOX_HOME,
  SANDBOX_USER,
  execDir,
  execEvents,
  killExec,
  runningExecs,
  startExec,
} from "./exec";
import {
  BRIDGE_PROTOCOL,
  fail,
  integerField,
  json,
  messageOf,
  readJson,
  recordField,
  stringField,
} from "./http";
import { parseRoute } from "./route";
import type { Route } from "./route";

/** The Worker's bindings. */
export interface Env {
  readonly SANDBOX: DurableObjectNamespace<SandcastleSandbox>;
  readonly SANDCASTLE_BRIDGE_TOKEN?: string;
}

/** How long a sandbox lives with no request, unless the create asks otherwise. */
const DEFAULT_INACTIVITY_MS = 10 * 60 * 1000;

/** The Containers platform's cap on the inactivity timeout. */
const MAX_INACTIVITY_MS = 6 * 60 * 60 * 1000;

/** Requests keep a Container awake; a running process does not. */
const KEEPALIVE_MS = 60 * 1000;

const INSTANCE_TYPES = [
  "lite",
  "basic",
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;

type InstanceType = (typeof INSTANCE_TYPES)[number];

const isInstanceType = (value: string): value is InstanceType =>
  INSTANCE_TYPES.some((type) => type === value);

/** A storage key per running command. */
const EXEC_KEY = "exec:";

/** The instance type a create asks for, checked. */
const instanceOf = (body: Record<string, unknown>): InstanceType => {
  const instance = stringField(body, "instance") ?? "standard-1";
  if (!isInstanceType(instance)) {
    throw new TypeError(`unknown instance type: ${instance}`);
  }
  return instance;
};

/** The response for a thrown error. */
const errorResponse = (error: unknown): Response => {
  if (SandboxFileError.is(error)) {
    return fail(error.code === "ENOENT" ? 404 : 400, messageOf(error));
  }
  if (error instanceof TypeError || error instanceof SyntaxError) {
    return fail(400, messageOf(error));
  }
  return fail(500, messageOf(error));
};

/** The `path` query parameter, which must be absolute. */
const pathOf = (url: URL): string => {
  const path = url.searchParams.get("path") ?? "";
  if (!path.startsWith("/")) throw new TypeError("path must be absolute");
  return path;
};

/** A sandbox: one Container and the commands running in it. */
export class SandcastleSandbox extends DurableObject<Env> {
  readonly #container: Container;
  readonly #files: Files;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const { container } = ctx;
    if (container === undefined) {
      throw new Error("the Durable Object has no Container attached");
    }
    this.#container = container;
    this.#files = new Files(container);
    // Each Durable Object instance sets its own timeout; it isn't inherited.
    if (container.running) {
      void ctx.blockConcurrencyWhile(async () =>
        container.setInactivityTimeout(this.#inactivityMs()),
      );
    }
  }

  override async fetch(request: Request): Promise<Response> {
    try {
      const route = parseRoute(new URL(request.url));
      if (route === undefined) return fail(404, "not found");
      return await this.#dispatch(request, route);
    } catch (error) {
      return errorResponse(error);
    }
  }

  /** Each check is a request to the Container, so it stays awake. */
  override async alarm(): Promise<void> {
    if (!this.#container.running) return;
    const keys = [...this.ctx.storage.kv.list({ prefix: EXEC_KEY })].map(
      ([key]) => key.slice(EXEC_KEY.length),
    );
    const running = new Set(
      await runningExecs(
        this.#container,
        keys.map((key) => execDir(key)),
      ),
    );
    for (const execId of keys) {
      if (!running.has(execDir(execId))) {
        this.ctx.storage.kv.delete(`${EXEC_KEY}${execId}`);
      }
    }
    if (running.size > 0) {
      await this.ctx.storage.setAlarm(Date.now() + KEEPALIVE_MS);
    }
  }

  async #dispatch(request: Request, route: Route): Promise<Response> {
    const { method } = request;
    if (route.kind === "sandbox") {
      if (method === "POST") return this.#create(route.id, request);
      if (method === "GET") return this.#status(route.id);
      if (method === "DELETE") return this.#destroy();
    }
    if (route.kind !== "sandbox" && !this.#container.running) {
      return fail(409, `sandbox ${route.id} is not running`);
    }
    if (route.kind === "exec" && method === "POST") return this.#exec(request);
    if (route.kind === "events" && method === "GET") {
      return this.#events(route.execId, new URL(request.url));
    }
    if (route.kind === "kill" && method === "POST") {
      return json({ killed: await killExec(this.#container, route.execId) });
    }
    if (route.kind === "files") return this.#file(request);
    return fail(405, `${method} is not allowed here`);
  }

  async #create(id: string, request: Request): Promise<Response> {
    if (this.#container.running) {
      return fail(409, `sandbox ${id} already exists`);
    }
    const body = await readJson(request);
    const inactivityMs =
      integerField(body, "inactivityTimeoutMs") ?? DEFAULT_INACTIVITY_MS;
    if (inactivityMs > MAX_INACTIVITY_MS) {
      throw new TypeError("inactivityTimeoutMs must be at most 6 hours");
    }
    const image = this.#container.images["sandbox"];
    if (image === undefined) {
      throw new Error("wrangler config has no `sandbox` image");
    }
    this.#container.start({
      image,
      instance: instanceOf(body),
      enableInternet: true,
      labels: { sandcastle: id },
    });
    this.ctx.storage.kv.put("inactivityMs", inactivityMs);
    await this.#container.setInactivityTimeout(inactivityMs);
    return json(
      { id, protocol: BRIDGE_PROTOCOL, home: SANDBOX_HOME, user: "agent" },
      201,
    );
  }

  #status(id: string): Response {
    const execs = [...this.ctx.storage.kv.list({ prefix: EXEC_KEY })].map(
      ([key]) => key.slice(EXEC_KEY.length),
    );
    return json({ id, running: this.#container.running, execs });
  }

  async #destroy(): Promise<Response> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    if (this.#container.running) await this.#container.destroy();
    return new Response(null, { status: 204 });
  }

  async #exec(request: Request): Promise<Response> {
    const body = await readJson(request);
    const command = stringField(body, "command");
    if (command === undefined) throw new TypeError("command is required");
    const execId = await startExec(this.#container, this.#files, {
      command,
      cwd: stringField(body, "cwd") ?? SANDBOX_HOME,
      env: recordField(body, "env"),
      root: body["root"] === true,
      stdin: stringField(body, "stdin"),
    });
    this.ctx.storage.kv.put(`${EXEC_KEY}${execId}`, true);
    await this.ctx.storage.setAlarm(Date.now() + KEEPALIVE_MS);
    return json({ execId }, 201);
  }

  async #events(execId: string, url: URL): Promise<Response> {
    // Fails with ENOENT (a 404) for an exec id this sandbox never ran.
    await this.#files.stat(execDir(execId));
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const stderrTail = Number(url.searchParams.get("stderrTail") ?? "65536");
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new TypeError("offset must be a byte offset");
    }
    const stream = await execEvents(this.#container, {
      execId,
      offset,
      stderrTail: Number.isSafeInteger(stderrTail) ? stderrTail : 65_536,
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-cache",
      },
    });
  }

  async #file(request: Request): Promise<Response> {
    const path = pathOf(new URL(request.url));
    if (request.method === "GET") {
      const file = await this.#files.readFile(path);
      return new Response(file.body, {
        headers: { "Content-Type": "application/octet-stream" },
      });
    }
    if (request.method !== "PUT") {
      return fail(405, `${request.method} is not allowed here`);
    }
    const parent = path.slice(0, path.lastIndexOf("/")) || "/";
    await this.#files.mkdir(parent, { recursive: true, user: SANDBOX_USER });
    await this.#files.writeFile(path, request.body ?? "", {
      user: SANDBOX_USER,
    });
    return new Response(null, { status: 204 });
  }

  #inactivityMs(): number {
    const stored = this.ctx.storage.kv.get<number>("inactivityMs");
    return stored ?? DEFAULT_INACTIVITY_MS;
  }
}
