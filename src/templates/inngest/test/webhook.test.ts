import type { FinishReport } from "@ai-hero/sandcastle";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";
import { FINISHED_PATH } from "../src/run.js";
import { finishedEventData, MAX_EVENT_BYTES } from "../src/webhook.js";
import { WEBHOOK_SECRET } from "./app.js";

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
