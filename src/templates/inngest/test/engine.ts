import { claudeCode } from "@ai-hero/sandcastle";
import { general } from "@ai-hero/sandcastle/tasks";
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { runRequested } from "../src/events.js";
import { createRunFunction } from "../src/run.js";
import { cloneRepo } from "../src/setup.js";
import type { App } from "./app.js";
import { WEBHOOK_SECRET } from "./app.js";
import type { World } from "./world.js";

// The Inngest side of the tests: the run function on Inngest's test engine,
// with no Inngest Cloud.
//
// The wait is a stand-in (see `standInWait`): the @inngest/test pinned here
// can mock a `step.waitForEvent` that times out, but inngest 4 rejects a
// mocked event, validating it before the mock has resolved.

/** What the run function asked `step.waitForEvent` to wait for. */
export interface Wait {
  readonly if: string | undefined;
  readonly timeout: unknown;
}

/** How the stand-in wait ends: with the route's event, or a timeout. */
export interface WaitPlan {
  /** Runs when the wait starts, e.g. to let the agent answer. */
  readonly onWait: () => Promise<void>;
  /** Resolves when the wait times out. Default: never. */
  readonly timeout?: () => Promise<void>;
}

/**
 * Stands in for Inngest's `step.waitForEvent`: runs `onWait`, then resolves
 * with the first event the route sent, when the wait's `if` matches its
 * sandboxId, or with null (a timeout) when `timeout` resolves first. Like the
 * real step, it waits once: the test engine runs the function again for each
 * step, and later runs get the same answer. `waits` records each wait.
 */
const standInWait = (app: App, plan: WaitPlan, waits: Wait[]) => {
  let answer: Promise<unknown> | undefined;
  const wait = async (condition: string | undefined) => {
    await plan.onWait();
    const event = await Promise.race(
      plan.timeout === undefined
        ? [app.finished()]
        : [app.finished(), plan.timeout()],
    );
    return event !== undefined &&
      condition === `async.data.sandboxId == "${event.data.sandboxId}"`
      ? { ...event, id: "event-1", ts: Date.now() }
      : null;
  };
  const waitForEvent = async (
    _id: unknown,
    options: { readonly if?: string; readonly timeout: unknown },
  ) => {
    if (answer === undefined) {
      waits.push({ if: options.if, timeout: options.timeout });
      answer = wait(options.if);
    }
    return answer;
  };
  return (raw: Parameters<typeof mockCtx>[0]): ReturnType<typeof mockCtx> => {
    const ctx = mockCtx(raw);
    // Its generic signature can't be met by a plain function, so assign it.
    Object.assign(ctx.step, { waitForEvent });
    return ctx;
  };
};

/** What a run needs: where it is, the app, and how its wait ends. */
export interface RunOptions {
  readonly world: World;
  readonly app: App;
  /** Where the sandbox POSTs its report. Default: the app. */
  readonly appUrl?: string;
  readonly limits?: typeof general.limits;
  readonly wait: WaitPlan;
}

/** Runs the run function once, from a `sandcastle/run.requested` event. */
export const runOnce = async (options: RunOptions) => {
  const { world, app } = options;
  const waits: Wait[] = [];
  const engine = new InngestTestEngine({
    function: createRunFunction({
      provider: world.provider,
      appUrl: options.appUrl ?? app.url,
      webhookSecret: WEBHOOK_SECRET,
      sandboxEnv: { PATH: world.path },
      setup: cloneRepo,
      agent: claudeCode("sonnet"),
      limits: options.limits ?? general.limits,
    }),
    transformCtx: standInWait(app, options.wait, waits),
  });
  const { result, error } = await engine.execute({
    events: [
      {
        name: runRequested.name,
        data: { repo: world.repo, prompt: "Say hello." },
      },
    ],
  });
  return { result, error, waits };
};
