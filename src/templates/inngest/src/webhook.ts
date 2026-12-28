import type {
  FinishReport,
  FinishReportVerificationFailure,
} from "@ai-hero/sandcastle";
import { verifyFinishReport } from "@ai-hero/sandcastle";
import { Hono } from "hono";
import type { RunFinished } from "./events.js";
import { runFinished } from "./events.js";
import { runSecret } from "./secret.js";

/**
 * Inngest's maximum event size on its Free plan: 256 KiB (3 MiB on Pro and
 * Business). Raise it to match your plan. See "Maximum event size" in
 * https://www.inngest.com/docs/usage-limits/inngest
 */
export const MAX_EVENT_BYTES = 256 * 1024;

/** The finished event, as the route hands it on. */
export type FinishedEvent = ReturnType<typeof runFinished.create>;

/** What the webhook route needs. */
export interface FinishedRouteOptions {
  /** The app's secret, which each run's finish-report secret is derived from. */
  readonly webhookSecret: string;
  /** Sends the finished event: `inngest.send` in the app. */
  readonly send: (event: FinishedEvent) => Promise<unknown>;
  /** The largest event, in bytes, that `send` may be handed. */
  readonly maxEventBytes: number;
}

const bytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** `report` with every session's and process's output tail emptied. */
const withoutOutputTails = (report: FinishReport): FinishReport => {
  const sessions = Object.fromEntries(
    Object.entries(report.data.sessions).map(([name, session]) => [
      name,
      { ...session, outputTail: "" },
    ]),
  );
  const processes = report.data.processes.map((reported) => ({
    ...reported,
    outputTail: "",
  }));
  return { ...report, data: { ...report.data, sessions, processes } };
};

/**
 * The finished event's data for `report`: the whole report, or, when that
 * would make the event bigger than `maxEventBytes`, the report without its
 * output tails. The rest (final messages, outputs, the failure) always stays.
 */
export const finishedEventData = (
  report: FinishReport,
  maxEventBytes: number,
): RunFinished => {
  const whole: RunFinished = { sandboxId: report.data.sandboxId, report };
  const event = { name: runFinished.name, data: whole };
  return bytes(event) <= maxEventBytes
    ? whole
    : { ...whole, report: withoutOutputTails(report) };
};

const isVerificationError = (
  error: unknown,
): error is { readonly reason: FinishReportVerificationFailure } =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  error._tag === "FinishReportVerificationError";

/**
 * The sandbox retries any answer but a 2xx or a 410. A bad signature may be
 * someone else's request, so it gets a 401. A signed report that still
 * can't be read won't read better next time, so it gets a 410, which stops
 * the retries; the run then reads the report itself when its wait times out.
 */
const STATUS: Record<FinishReportVerificationFailure, 401 | 410> = {
  "missing-headers": 401,
  "bad-signature": 401,
  "stale-timestamp": 401,
  "malformed-body": 410,
  "output-invalid": 410,
};

/**
 * The finish-report webhook: `POST /:runId`. It verifies the report with the
 * run's secret, then sends it on as the finished event the run waits for.
 */
export const finishedRoute = (options: FinishedRouteOptions): Hono => {
  const app = new Hono();
  app.post("/:runId", async (c) => {
    if (options.webhookSecret === "") {
      return c.text("SANDCASTLE_WEBHOOK_SECRET is not set.", 500);
    }
    const report = await verifyFinishReport({
      body: await c.req.text(),
      headers: c.req.raw.headers,
      secret: runSecret(options.webhookSecret, c.req.param("runId")),
    }).catch((error: unknown) => {
      if (isVerificationError(error)) {
        return error;
      }
      throw error;
    });
    if ("reason" in report) {
      return c.text(`Rejected: ${report.reason}`, STATUS[report.reason]);
    }
    await options.send(
      runFinished.create(finishedEventData(report, options.maxEventBytes)),
    );
    return c.body(null, 204);
  });
  return app;
};
