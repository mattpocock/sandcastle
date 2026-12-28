import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { general } from "@ai-hero/sandcastle/tasks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "./app.js";
import { startApp } from "./app.js";
import { runOnce } from "./engine.js";
import type { World } from "./world.js";
import { makeWorld, reportWritten } from "./world.js";

// The run function end to end, on Inngest's test engine and Sandcastle's fake
// sandbox, with the webhook route on a local server: see world.ts, app.ts and
// engine.ts. The fake sandbox runs `sh`, so these need macOS, Linux or WSL.

describe("the run function", () => {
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
    const { result, waits } = await runOnce({
      world,
      app,
      wait: { onWait: world.go },
    });

    const {
      data: { sandboxId },
    } = await app.finished();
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
    expect(waits).toStrictEqual([
      {
        if: `async.data.sandboxId == "${sandboxId}"`,
        timeout: `${String(general.limits.timeLimitMinutes + 10)}m`,
      },
    ]);
    expect(existsSync(world.provider.pathOf(sandboxId))).toBe(false);
  });

  it("returns a time-limit report when the work outlives its deadline", async () => {
    const { result } = await runOnce({
      world,
      app,
      limits: { ...general.limits, deadlineMinutes: 0.05 },
      // The agent never answers: the deadline stops it, and the report says so.
      wait: { onWait: async () => {} },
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
    const { result } = await runOnce({
      world,
      app,
      // Nothing listens here, so the report never reaches the route.
      appUrl: "http://127.0.0.1:9",
      // The wait times out once the sandbox has written its report.
      wait: { onWait: world.go, timeout: async () => reportWritten(world) },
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
    await expect(readdir(world.sandboxes)).resolves.toStrictEqual([]);
  });
});
