import { claudeCode } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
import { general } from "@ai-hero/sandcastle/tasks";
import { Hono } from "hono";
import { serve } from "inngest/hono";
import { inngest } from "./client.js";
import { createRunFunction, FINISHED_PATH } from "./run.js";
import { cloneRepo } from "./setup.js";
import type { FinishedRouteOptions } from "./webhook.js";
import { finishedRoute, MAX_EVENT_BYTES } from "./webhook.js";

// The app Vercel serves (its default export). See README.md for the
// environment it reads.

/** What the app serves. */
export interface AppOptions extends FinishedRouteOptions {
  /** The Inngest functions to serve at `/api/inngest`. */
  readonly functions: Parameters<typeof serve>[0]["functions"];
}

/**
 * The app: Inngest's endpoint at `/api/inngest`, and the finish-report
 * webhook each sandbox POSTs to, at `/api/sandcastle/finished/:runId`.
 */
export const createApp = (options: AppOptions): Hono => {
  const app = new Hono();
  app.on(
    ["GET", "PUT", "POST"],
    "/api/inngest",
    serve({ client: inngest, functions: options.functions }),
  );
  app.route(FINISHED_PATH, finishedRoute(options));
  return app;
};

const env = (name: string): string => process.env[name] ?? "";

/** The sandbox gets these from the app's env, when they're set, and nothing else. */
const SANDBOX_ENV_NAMES = [
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "GH_TOKEN",
];

const webhookSecret = env("SANDCASTLE_WEBHOOK_SECRET");

/** Runs one `general` task on Daytona, from a `sandcastle/run.requested` event. */
export const runTask = createRunFunction({
  // To switch provider, change this line, e.g. to `e2b()` from
  // "@ai-hero/sandcastle/sandboxes/e2b". daytona() reads DAYTONA_API_KEY,
  // and the sandbox never sees it.
  provider: daytona(),
  appUrl: env("APP_URL"),
  webhookSecret,
  sandboxEnv: Object.fromEntries(
    SANDBOX_ENV_NAMES.filter((name) => env(name) !== "").map((name) => [
      name,
      env(name),
    ]),
  ),
  setup: cloneRepo,
  agent: claudeCode("sonnet"),
  limits: general.limits,
});

export default createApp({
  functions: [runTask],
  webhookSecret,
  send: async (event) => inngest.send(event),
  maxEventBytes: MAX_EVENT_BYTES,
});
