/**
 * The `exec` of the Cloudflare sandbox provider (`./cloudflare.ts`). The
 * bridge starts each command detached and streams its stdout from a byte
 * offset, so when the event stream drops, `exec` reconnects where it left
 * off and the command never notices.
 */

import { setTimeout as sleep } from "node:timers/promises";
import type { ExecResult, IsolatedSandboxHandle } from "../SandboxProvider.js";
import { BoundedTail } from "../boundedTail.js";
import {
  CloudflareBridgeError,
  bridgeJson,
  bridgeRequest,
} from "./cloudflareHttp.js";
import type { Bridge } from "./cloudflareHttp.js";
import { parseEvent } from "./cloudflareEvents.js";
import type { ExecEvent } from "./cloudflareEvents.js";

type ExecOptions = Parameters<IsolatedSandboxHandle["exec"]>[1];

/** An event stream idle this long has dropped: the bridge beats every 15 s. */
const EVENTS_IDLE_MS = 60_000;

/** Reconnect attempts in a row, with no progress, before giving up. */
const MAX_RECONNECTS = 6;

/** What `exec` needs from the provider. */
export interface ExecContext {
  readonly bridge: Bridge;
  readonly sandboxId: string;
  readonly worktreePath: string;
  readonly env: Record<string, string>;
  readonly maxTail: number;
}

/** Collect stdout (as lines for `onLine`, or raw) into bounded tails. */
const outputSink = (
  onLine: ((line: string) => void) | undefined,
  maxTail: number,
) => {
  const tail = new BoundedTail(maxTail, onLine === undefined ? "" : "\n");
  const decoder = new TextDecoder();
  let partial = "";
  const push = (text: string): void => {
    if (onLine === undefined) {
      tail.push(text);
      return;
    }
    const lines = (partial + text).split("\n");
    partial = lines.pop() ?? "";
    for (const line of lines) {
      tail.push(line);
      onLine(line);
    }
  };
  return {
    write: (bytes: Uint8Array): void => {
      push(decoder.decode(bytes, { stream: true }));
    },
    finish: (): string => {
      push(decoder.decode());
      if (partial !== "") {
        tail.push(partial);
        onLine?.(partial);
        partial = "";
      }
      return tail.toString();
    },
  };
};

type Sink = ReturnType<typeof outputSink>;

/** Start the command and return its exec id. */
const startExec = async (
  ctx: ExecContext,
  command: string,
  opts: ExecOptions,
): Promise<string> => {
  const body = await bridgeJson(ctx.bridge, {
    method: "POST",
    path: `/v1/sandboxes/${ctx.sandboxId}/exec`,
    body: {
      command,
      cwd: opts?.cwd ?? ctx.worktreePath,
      env: ctx.env,
      root: opts?.sudo === true,
      ...(opts?.stdin === undefined ? {} : { stdin: opts.stdin }),
    },
    timeoutMs: 120_000,
    what: `starting \`${command}\``,
  });
  if (
    typeof body !== "object" ||
    body === null ||
    !("execId" in body) ||
    typeof body.execId !== "string"
  ) {
    throw new Error("cloudflare(): the bridge returned no exec id");
  }
  return body.execId;
};

/** One command being followed: where, how far, and where its stdout goes. */
interface Follow {
  readonly ctx: ExecContext;
  readonly execId: string;
  readonly sink: Sink;
  /** The byte offset of stdout read so far, across connections. */
  offset: number;
}

/** The events of one connection, from the offset reached, as they arrive. */
const connectionEvents = async function* (
  run: Follow,
): AsyncGenerator<ExecEvent> {
  const { ctx } = run;
  const query = `offset=${String(run.offset)}&stderrTail=${String(ctx.maxTail)}`;
  const response = await bridgeRequest(ctx.bridge, {
    method: "GET",
    path: `/v1/sandboxes/${ctx.sandboxId}/exec/${run.execId}/events?${query}`,
    timeoutMs: EVENTS_IDLE_MS,
    what: "streaming a command's output",
  });
  let buffered = "";
  for await (const chunk of response as AsyncIterable<unknown>) {
    if (!(chunk instanceof Uint8Array)) continue;
    buffered += Buffer.from(chunk).toString("utf8");
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      if (line !== "") yield parseEvent(line);
    }
  }
};

/** A failure a reconnect can't fix: the bridge answered with a 4xx. */
const isFinal = (error: unknown): boolean =>
  error instanceof CloudflareBridgeError &&
  error.status !== undefined &&
  error.status < 500;

interface Exit {
  readonly exitCode: number;
  readonly stderr: string;
}

/** Follow one connection to the exit, or to its end; advances the offset. */
const followConnection = async (run: Follow): Promise<Exit | undefined> => {
  for await (const event of connectionEvents(run)) {
    if (event.type === "stdout" && event.offset > run.offset) {
      // Only the bytes past what we have: a replay never repeats a line.
      const bytes = event.data;
      run.sink.write(
        bytes.subarray(bytes.length - (event.offset - run.offset)),
      );
      run.offset = event.offset;
    } else if (event.type === "exit") {
      return event;
    } else if (event.type === "lost") {
      throw new CloudflareBridgeError({
        message:
          "cloudflare(): the command was lost: it ended without an exit code (did the Container stop?)",
        status: 410,
      });
    }
  }
  return undefined;
};

/**
 * Follow the command to its exit, reconnecting from the offset reached.
 * `failures` counts reconnects in a row that made no progress.
 */
const followToExit = async (run: Follow, failures: number): Promise<Exit> => {
  const before = run.offset;
  try {
    const exit = await followConnection(run);
    if (exit !== undefined) return exit;
  } catch (error) {
    if (isFinal(error) || failures >= MAX_RECONNECTS) throw error;
  }
  const next = run.offset > before ? 1 : failures + 1;
  if (next > MAX_RECONNECTS) {
    throw new Error("cloudflare(): the command's output stream kept closing");
  }
  await sleep(Math.min(250 * 2 ** next, 10_000));
  return followToExit(run, next);
};

/** The handle's `exec`, bound to one sandbox. */
export const makeExec =
  (ctx: ExecContext) =>
  async (command: string, opts?: ExecOptions): Promise<ExecResult> => {
    const sink = outputSink(opts?.onLine, ctx.maxTail);
    const execId = await startExec(ctx, command, opts);
    const run: Follow = { ctx, execId, sink, offset: 0 };
    const { exitCode, stderr } = await followToExit(run, 0);
    return { stdout: sink.finish(), stderr, exitCode };
  };
