import type { FinishReport } from "@ai-hero/sandcastle";
import { eventType, staticSchema } from "inngest";

// Inngest wants event data to be a Record, so each interface extends one.

/** What starts a run: the repo to clone and the prompt to run on it. */
export interface RunRequested extends Record<string, unknown> {
  /** The repo's clone URL, e.g. `https://github.com/acme/widgets.git`. */
  readonly repo: string;
  /** What the agent should do, in your words. */
  readonly prompt: string;
}

/** What the webhook route sends once a run's finish report checks out. */
export interface RunFinished extends Record<string, unknown> {
  /** The sandbox the report came from: the wait matches on it. */
  readonly sandboxId: string;
  /** The verified report, minus its output tails if they made it too big. */
  readonly report: FinishReport;
}

/** Send this event to start a run. */
export const runRequested = eventType("sandcastle/run.requested", {
  schema: staticSchema<RunRequested>(),
});

/** The webhook route sends this when a run's sandbox reports back. */
export const runFinished = eventType("sandcastle/run.finished", {
  schema: staticSchema<RunFinished>(),
});

/** What a run returns: its verified report, or what was left when none came. */
export type RunResult =
  | { readonly status: "finished"; readonly report: FinishReport }
  | {
      readonly status: "no-report";
      /**
       * The report the sandbox wrote, read back after the wait timed out.
       * Nothing signed it on the way, so check it before you trust it.
       * Absent when the sandbox was gone or had written none.
       */
      readonly unsignedReport?: FinishReport;
    };
