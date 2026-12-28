import type { AgentProvider, SandboxProvider } from "@ai-hero/sandcastle";
import { createSandbox, reattachSandbox } from "@ai-hero/sandcastle";
import type { TaskLimits } from "@ai-hero/sandcastle/tasks";
import { general } from "@ai-hero/sandcastle/tasks";
import { inngest } from "./client.js";
import type { RunRequested, RunResult, RunFinished } from "./events.js";
import { runFinished, runRequested } from "./events.js";
import { runSecret } from "./secret.js";
import type { Setup } from "./setup.js";

/** The route the sandbox POSTs its finish report to, under the app's URL. */
export const FINISHED_PATH = "/api/sandcastle/finished";

/** How long the wait runs past the sandbox's time limit, as a backstop. */
const WAIT_MARGIN_MINUTES = 10;

/** What the run function needs, so tests can swap the provider and agent. */
export interface RunOptions<Native> {
  /** Where sandboxes run. It must be detachable. */
  readonly provider: SandboxProvider<Native, true>;
  /** The app's public URL, which the sandbox must reach, e.g. `https://you.vercel.app`. */
  readonly appUrl: string;
  /** The app's secret, which each run's finish-report secret is derived from. */
  readonly webhookSecret: string;
  /** The sandbox's whole env: the agent's key and `GH_TOKEN`. */
  readonly sandboxEnv: Readonly<Record<string, string>>;
  /** Gets the code into the sandbox; returns the directory the task runs in. */
  readonly setup: Setup;
  /** The agent the task runs. */
  readonly agent: AgentProvider;
  /** The sandbox's time limit and the detached work's deadline. */
  readonly limits: TaskLimits;
}

/** Creates the sandbox, sets it up, starts the task and detaches. */
const start = async <Native>(
  options: RunOptions<Native>,
  data: RunRequested,
  runId: string,
): Promise<{ readonly sandboxId: string }> => {
  const sandbox = await createSandbox({
    provider: options.provider,
    env: options.sandboxEnv,
    timeLimitMinutes: options.limits.timeLimitMinutes,
  });
  try {
    const workingDirectory = await options.setup(sandbox, data.repo);
    await general.start(sandbox, {
      prompt: data.prompt,
      workingDirectory,
      agent: options.agent,
      skillsContext: { tracker: { kind: "github" } },
    });
    const appUrl = options.appUrl.replace(/\/+$/u, "");
    const receipt = await sandbox.detach({
      deadlineMinutes: options.limits.deadlineMinutes,
      finishReport: {
        url: `${appUrl}${FINISHED_PATH}/${encodeURIComponent(runId)}`,
        secret: runSecret(options.webhookSecret, runId),
      },
    });
    return { sandboxId: receipt.sandboxId };
  } catch (error) {
    // A retry starts over with a new sandbox: don't leave this one running.
    await sandbox.close();
    throw error;
  }
};

/**
 * Ends the sandbox. With no report from the webhook (the wait timed out), it
 * first reads the report the sandbox wrote itself, if there is one.
 */
const close = async <Native>(
  options: RunOptions<Native>,
  sandboxId: string,
  finished: RunFinished | undefined,
): Promise<RunResult> => {
  const sandbox = await reattachSandbox({
    provider: options.provider,
    sandboxId,
  });
  if (finished !== undefined) {
    await sandbox?.close();
    return { status: "finished", report: finished.report };
  }
  const status = await sandbox?.status();
  const unsignedReport = status?.detached?.finishReport;
  await sandbox?.close();
  return unsignedReport === undefined
    ? { status: "no-report" }
    : { status: "no-report", unsignedReport };
};

const requireSet = (options: RunOptions<unknown>): void => {
  const missing = [
    ...(options.appUrl === "" ? ["APP_URL"] : []),
    ...(options.webhookSecret === "" ? ["SANDCASTLE_WEBHOOK_SECRET"] : []),
  ];
  if (missing.length > 0) {
    throw new Error(`Set ${missing.join(" and ")} in the app's environment.`);
  }
};

/**
 * The run function: start a task in a fresh sandbox and detach, wait for its
 * finish report, then close the sandbox.
 */
export const createRunFunction = <Native>(options: RunOptions<Native>) =>
  inngest.createFunction(
    { id: "sandcastle-run", triggers: [runRequested] },
    async ({ event, step, runId }) => {
      requireSet(options);
      const { sandboxId } = await step.run("start", async () =>
        start(options, event.data, runId),
      );
      // The deadline ends the work before the time limit, and the sandbox
      // reports then. The timeout is for a sandbox that died without one.
      const finished = await step.waitForEvent("finished", {
        event: runFinished,
        if: `async.data.sandboxId == "${sandboxId}"`,
        timeout: `${options.limits.timeLimitMinutes + WAIT_MARGIN_MINUTES}m`,
      });
      return step.run("close", async () =>
        close(options, sandboxId, finished?.data),
      );
    },
  );
