import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { FinishReport } from "@ai-hero/sandcastle";
import { claudeCode, reattachSandbox } from "@ai-hero/sandcastle";
import type { TaskLimits } from "@ai-hero/sandcastle/tasks";
import { general } from "@ai-hero/sandcastle/tasks";
import type { FakeSandboxProvider } from "@ai-hero/sandcastle/testing";
import { fakeSandbox } from "@ai-hero/sandcastle/testing";
import { serve } from "@hono/node-server";
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runRequested } from "../src/events.js";
import { createApp } from "../src/index.js";
import { createRunFunction, FINISHED_PATH } from "../src/run.js";
import { cloneRepo } from "../src/setup.js";
import type { FinishedEvent } from "../src/webhook.js";
import { finishedEventData, MAX_EVENT_BYTES } from "../src/webhook.js";

// The run function end to end, on Inngest's test engine and Sandcastle's fake
// sandbox: real temp directories and processes, no Daytona, no Inngest Cloud
// and no model. A stand-in `claude` on the sandbox's PATH plays the agent. The
// webhook route runs on a local server, and the wait gets the event it sends.
//
// The wait is a stand-in too (see `standInWait`): @inngest/test 1.0.0 can mock
// a `step.waitForEvent` that times out, but inngest 4 rejects a mocked event,
// validating it before the mock has resolved.

const WEBHOOK_SECRET = "test-app-secret";

/** A stand-in Claude Code CLI: it answers once `goFile` exists. */
const standInClaude = (goFile: string): string =>
  [
    "#!/bin/sh",
    "IFS= read -r _prompt",
    `echo '${JSON.stringify({ type: "system", subtype: "init", session_id: "s-run" })}'`,
    `while [ ! -f '${goFile}' ]; do sleep 0.05; done`,
    `echo '${JSON.stringify({ type: "result", is_error: false, result: "Hello from the run." })}'`,
  ].join("\n");

/** The world one test runs in. */
interface World {
  readonly dir: string;
  readonly provider: FakeSandboxProvider;
  /** The repo the run clones. */
  readonly repo: string;
  /** Lets the stand-in agent answer. */
  readonly go: () => Promise<void>;
  /** The sandbox PATH that finds the stand-in agent first. */
  readonly path: string;
}

const makeWorld = async (): Promise<World> => {
  const dir = await mkdtemp(path.join(tmpdir(), "sandcastle-inngest-"));
  const bin = path.join(dir, "bin");
  await mkdir(bin);
  await mkdir(path.join(dir, "sandboxes"));
  const goFile = path.join(dir, "go");
  await writeFile(path.join(bin, "claude"), standInClaude(goFile));
  await chmod(path.join(bin, "claude"), 0o755);
  const repo = path.join(dir, "repo");
  execFileSync("git", ["init", "--quiet", repo]);
  execFileSync("git", [
    "-C",
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--quiet",
    "--allow-empty",
    "--message",
    "Initial commit",
  ]);
  return {
    dir,
    provider: fakeSandbox({ rootDir: path.join(dir, "sandboxes") }),
    repo,
    go: async () => writeFile(goFile, ""),
    path: `${bin}:${process.env["PATH"] ?? ""}`,
  };
};

/** The app on a local port, and the finished events its webhook route sent. */
const startApp = async () => {
  const sent: FinishedEvent[] = [];
  const arrivals = new EventTarget();
  const app = createApp({
    functions: [],
    webhookSecret: WEBHOOK_SECRET,
    send: async (event) => {
      sent.push(event);
      arrivals.dispatchEvent(new Event("sent"));
    },
    maxEventBytes: MAX_EVENT_BYTES,
  });
  let server: ReturnType<typeof serve> | undefined;
  const port = await new Promise<number>((resolve) => {
    server = serve(
      { fetch: app.fetch, port: 0, hostname: "127.0.0.1" },
      (info) => {
        resolve(info.port);
      },
    );
  });
  return {
    url: `http://127.0.0.1:${String(port)}`,
    /** The first finished event the route sent, once it has. */
    finished: async (): Promise<FinishedEvent> => {
      if (sent[0] === undefined) {
        await once(arrivals, "sent");
      }
      const [event] = sent;
      if (event === undefined) {
        throw new Error("no event");
      }
      return event;
    },
    close: async () => {
      server?.close();
      if (server !== undefined) {
        await once(server, "close");
      }
    },
  };
};

type App = Awaited<ReturnType<typeof startApp>>;

/**
 * Stands in for Inngest's `step.waitForEvent`: calls `onWait`, then resolves
 * with the first event the route sent, when the wait's `if` matches its
 * sandboxId, or with null (a timeout) when `timeout` resolves first. Like the
 * real step, it waits once: the test engine runs the function again for each
 * step, and later runs get the same answer.
 */
const standInWait = (
  app: App,
  onWait: () => Promise<void>,
  timeout: () => Promise<void> = async () => new Promise(() => {}),
) => {
  let answer: Promise<unknown> | undefined;
  const wait = async (condition: string | undefined) => {
    await onWait();
    const event = await Promise.race([app.finished(), timeout()]);
    return event !== undefined &&
      condition === `async.data.sandboxId == "${event.data.sandboxId}"`
      ? { ...event, id: "event-1", ts: Date.now() }
      : null;
  };
  const waitForEvent = vi.fn(
    async (_id: unknown, options: { readonly if?: string }) => {
      answer ??= wait(options.if);
      return answer;
    },
  );
  return (raw: Parameters<typeof mockCtx>[0]): ReturnType<typeof mockCtx> => {
    const ctx = mockCtx(raw);
    // Its generic signature can't be met by a plain function, so assign it.
    Object.assign(ctx.step, { waitForEvent });
    return ctx;
  };
};

/** The run function, on the fake sandbox. */
const runFunction = (
  world: World,
  appUrl: string,
  limits: TaskLimits = general.limits,
) =>
  createRunFunction({
    provider: world.provider,
    appUrl,
    webhookSecret: WEBHOOK_SECRET,
    sandboxEnv: { PATH: world.path },
    setup: cloneRepo,
    agent: claudeCode("sonnet"),
    limits,
  });

const requested = (world: World) =>
  [
    {
      name: runRequested.name,
      data: { repo: world.repo, prompt: "Say hello." },
    },
  ] as const;

/** The one sandbox the world's provider made. */
const onlySandboxId = async (world: World): Promise<string> => {
  const [sandboxId] = await readdir(path.join(world.dir, "sandboxes"));
  if (sandboxId === undefined) {
    throw new Error("no sandbox");
  }
  return sandboxId;
};

/** Resolves once the sandbox has written its finish report. */
const reportWritten = async (world: World): Promise<void> => {
  const sandbox = await reattachSandbox({
    provider: world.provider,
    sandboxId: await onlySandboxId(world),
  });
  const status = await sandbox?.status();
  if (status?.detached?.finishReport === undefined) {
    await delay(100);
    await reportWritten(world);
  }
};

describe("the run function", { timeout: 60_000 }, () => {
  let world: World;
  let app: App;

  beforeEach(async () => {
    world = await makeWorld();
    app = await startApp();
  });

  afterEach(async () => {
    await world.provider.closeAll();
    await app.close();
    await rm(world.dir, { recursive: true, force: true });
  });

  it("succeeds: the report reaches the route, the wait matches it on sandboxId, and close ends the sandbox", async () => {
    const engine = new InngestTestEngine({
      function: runFunction(world, app.url),
      transformCtx: standInWait(app, world.go),
    });

    const { result, ctx } = await engine.execute({
      events: [...requested(world)],
    });

    const sandboxId = (await app.finished()).data.sandboxId;
    expect(result).toMatchObject({
      status: "finished",
      report: {
        data: {
          status: "succeeded",
          sandboxId,
          sessions: { general: { finalMessage: "Hello from the run." } },
        },
      },
    });
    expect(ctx.step.waitForEvent).toHaveBeenCalledWith("finished", {
      event: expect.objectContaining({ name: "sandcastle/run.finished" }),
      if: `async.data.sandboxId == "${sandboxId}"`,
      timeout: `${String(general.limits.timeLimitMinutes + 10)}m`,
    });
    expect(existsSync(world.provider.pathOf(sandboxId))).toBe(false);
  });

  it("returns a time-limit report when the work outlives its deadline", async () => {
    const engine = new InngestTestEngine({
      function: runFunction(world, app.url, {
        ...general.limits,
        deadlineMinutes: 0.05,
      }),
      // The agent never answers: the deadline stops it, and the report says so.
      transformCtx: standInWait(app, async () => {}),
    });

    const { result } = await engine.execute({
      events: [...requested(world)],
    });

    expect(result).toMatchObject({
      status: "finished",
      report: {
        data: {
          status: "failed",
          failure: { reason: "time-limit" },
          sessions: { general: { exitReason: "time-limit" } },
        },
      },
    });
  });

  it("with no webhook, the wait times out and close returns the report the sandbox wrote, unsigned", async () => {
    // Nothing listens at this URL, so the report never reaches the route.
    const engine = new InngestTestEngine({
      function: runFunction(world, "http://127.0.0.1:9"),
      // The wait times out once the sandbox has written its report.
      transformCtx: standInWait(app, world.go, async () =>
        reportWritten(world),
      ),
    });

    const { result } = await engine.execute({
      events: [...requested(world)],
    });

    expect(result).toMatchObject({
      status: "no-report",
      unsignedReport: {
        data: {
          status: "succeeded",
          sessions: { general: { finalMessage: "Hello from the run." } },
        },
      },
    });
    expect(await readdir(path.join(world.dir, "sandboxes"))).toStrictEqual([]);
  });
});

describe("the webhook route", () => {
  const route = createApp({
    functions: [],
    webhookSecret: WEBHOOK_SECRET,
    send: async () => {
      throw new Error("a rejected report must not be sent");
    },
    maxEventBytes: MAX_EVENT_BYTES,
  });

  it("rejects a report with a bad signature with 401", async () => {
    const response = await route.request(`${FINISHED_PATH}/run-1`, {
      method: "POST",
      body: JSON.stringify({ type: "sandcastle.detached.finished" }),
      headers: {
        "webhook-id": "msg_1",
        "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
        "webhook-signature": "v1,bm90LWEtc2lnbmF0dXJl",
      },
    });

    expect(response.status).toBe(401);
  });

  it("drops the output tails when the event would be over the size limit", () => {
    const report: FinishReport = {
      type: "sandcastle.detached.finished",
      version: 1,
      timestamp: new Date(0).toISOString(),
      data: {
        status: "succeeded",
        sandboxId: "sb-1",
        detachId: "d-1",
        processes: [],
        sessions: {
          general: {
            name: "general",
            agent: "claude-code",
            exitReason: "completed",
            finalMessage: "Done.",
            output: undefined,
            outputTail: "x".repeat(4096),
          },
        },
      },
    };

    expect(finishedEventData(report, MAX_EVENT_BYTES).report).toStrictEqual(
      report,
    );
    expect(finishedEventData(report, 1024).report.data.sessions).toStrictEqual({
      general: { ...report.data.sessions["general"], outputTail: "" },
    });
  });
});
