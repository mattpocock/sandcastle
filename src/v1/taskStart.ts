import { Effect, Either } from "effect";
import type { OutputDefinition } from "./Output.js";
import type { Sandbox } from "./Sandbox.js";
import type { OutputType, SessionProcess } from "./Session.js";
import { installSkills } from "./skills/installSkills.js";
import type { TaskRun, TaskSkillsContext } from "./Task.js";
import type { TaskClaim } from "./taskClaim.js";
import { claimTask } from "./taskClaim.js";
import { checkAgentOptions } from "./sessionRequest.js";
import { taskPrompt } from "./taskPrompt.js";

// The bundled task contract: what every task's `start` does, in order. A task
// never clones or runs git: the caller's setup has put the code in
// `workingDirectory`, and the task's git steps are in its prompt.

/** `tracker` is required by the types; this catches untyped callers. */
const checkTracker = (name: string, context: unknown): void => {
  if (
    typeof context !== "object" ||
    context === null ||
    !("tracker" in context) ||
    context.tracker === undefined
  ) {
    throw new TypeError(`${name}: skillsContext.tracker is required`);
  }
};

const install = async (
  sandbox: Sandbox,
  skills: TaskRun<undefined>["skills"],
  context: TaskSkillsContext,
): Promise<void> => {
  if (skills.length === 0) {
    return;
  }
  const done = await Effect.runPromise(
    Effect.either(
      installSkills(sandbox, skills, {
        agent: "claudeCode",
        tracker: context.tracker,
      }),
    ),
  );
  if (Either.isLeft(done)) {
    throw new Error(done.left.message, { cause: done.left.cause });
  }
};

/**
 * Rejects when the task needs the GitHub CLI and the sandbox has no `gh` on
 * its PATH. Not every image has it (Daytona's default doesn't).
 */
const requireGh = async (
  sandbox: Sandbox,
  run: Pick<TaskRun<undefined>, "name" | "gh">,
): Promise<void> => {
  if (run.gh === undefined) {
    return;
  }
  const probe = await sandbox.exec({
    command: "command -v gh",
    allowFailure: true,
  });
  if (probe.exitCode !== 0) {
    throw new Error(
      `${run.name}: the sandbox has no \`gh\` on its PATH: ${run.gh}. Install the GitHub CLI in the sandbox's image or snapshot.`,
    );
  }
};

/** The rest of `startTask`, once the session's name is taken. */
const spawnTask = async <O extends OutputDefinition | undefined>(
  sandbox: Sandbox,
  run: TaskRun<O>,
  claim: TaskClaim,
): Promise<SessionProcess<OutputType<O>>> => {
  await requireGh(sandbox, run);
  await install(sandbox, run.skills, run.skillsContext);
  claim.setDeadline();
  return sandbox.spawnSession({
    name: claim.session,
    agent: run.agent,
    prompt: taskPrompt({
      body: run.prompt,
      tracker: run.skillsContext.tracker,
      output: run.output,
    }),
    ...(run.output === undefined ? {} : { output: run.output }),
    ...(run.workingDirectory === undefined
      ? {}
      : { workingDirectory: run.workingDirectory }),
    ...(run.redact === undefined ? {} : { redact: run.redact }),
    ...(run.completionTimeoutSeconds === undefined
      ? {}
      : { completionTimeoutSeconds: run.completionTimeoutSeconds }),
  });
};

/**
 * Starts a bundled task: takes its session name on the handle (rejecting one
 * already running), checks the sandbox has `gh` if the task needs it,
 * installs its skills, then spawns one session of that name in its working
 * directory and resolves once it runs. The handle's default detach deadline
 * becomes the task's.
 */
export const startTask = async <O extends OutputDefinition | undefined>(
  sandbox: Sandbox,
  run: TaskRun<O>,
): Promise<SessionProcess<OutputType<O>>> => {
  checkTracker(run.name, run.skillsContext);
  checkAgentOptions(run);
  const claim = claimTask(sandbox, run);
  try {
    return await spawnTask(sandbox, run, claim);
  } finally {
    claim.release();
  }
};

/**
 * Rejects an input with no `workingDirectory`, before anything runs in the
 * sandbox: the types require it; this catches untyped callers, and inputs
 * from before tasks stopped cloning (`repo`, `githubToken`).
 */
export const requireWorkingDirectory = (
  name: string,
  workingDirectory: unknown,
): string => {
  if (typeof workingDirectory !== "string" || workingDirectory === "") {
    throw new TypeError(
      `${name}: workingDirectory is required: put the code in the sandbox first (e.g. \`git clone\` with \`sandbox.exec\`), then pass its directory`,
    );
  }
  return workingDirectory;
};
