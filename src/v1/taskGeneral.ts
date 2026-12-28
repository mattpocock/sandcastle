import type { OutputDefinition } from "./Output.js";
import { claudeCode } from "./agents.js";
import type { OutputMap } from "./FinishReport.js";
import type { Sandbox } from "./Sandbox.js";
import type {
  OutputType,
  SessionProcess,
  SessionRedaction,
} from "./Session.js";
import type {
  TaskAgentOptions,
  TaskLimits,
  TaskSkillsContext,
} from "./Task.js";
import { startTask } from "./taskStart.js";

/** What `general.start` takes. */
export interface GeneralInput<
  O extends OutputDefinition | undefined = undefined,
> extends TaskAgentOptions {
  /** The question or job, in your words. */
  readonly prompt: string;
  /**
   * Where the session runs, e.g. a repo your setup cloned with
   * `sandbox.exec` before `start`; the task never clones. Relative paths
   * resolve against the sandbox's working directory, which is the default.
   */
  readonly workingDirectory?: string;
  /** The tracker whose instructions go into the prompt. */
  readonly skillsContext: TaskSkillsContext;
  /** Typed JSON or text to hand back besides the final message. Its tag is added to the prompt. */
  readonly output?: O;
  /** What to mask in the session's events, which `follow()` reads. Default none. */
  readonly redact?: SessionRedaction;
  /**
   * The session's name and its key in the finish report.
   * Default `"general"`. Give each of several tasks on one handle its own,
   * and its own `workingDirectory` when they work on files: a start rejects
   * a name already running before it runs anything in the sandbox.
   */
  readonly name?: string;
}

/** `general.outputs(output, name)`: the caller's `Output`, under the session's name. */
export type GeneralOutputs<
  O extends OutputDefinition,
  Name extends string = "general",
> = Readonly<Record<Name, O>>;

/** The `general` bundled task: any prompt, answered by Claude Code on Sonnet unless you pass `agent`. */
export interface GeneralTask {
  /** The task's name, and its session's unless you pass `name`. */
  readonly name: "general";
  /** 30 minutes for the session; a 40-minute sandbox time limit leaves room for your setup and the report. */
  readonly limits: TaskLimits;
  /**
   * The `Output` definitions for `verifyFinishReport`: pass the same
   * `output` you gave `start`, or nothing, and the `name` you gave it,
   * if any. The final message is in the report either way.
   */
  readonly outputs: {
    (): OutputMap;
    <const O extends OutputDefinition>(output: O): GeneralOutputs<O>;
    <const O extends OutputDefinition, Name extends string>(
      output: O,
      name: Name,
    ): GeneralOutputs<O, Name>;
  };
  /**
   * Rejects a `name` already running on the handle before it runs anything
   * in the sandbox. Then spawns the session (named `name`, default
   * `"general"`) in `workingDirectory` and resolves once it runs. It never
   * clones. No skills are installed; the prompt carries the tracker
   * instructions, the output tag and the rule that no human is watching.
   * Rejects when the sandbox's kill time leaves less room than
   * `limits.deadlineMinutes`.
   */
  readonly start: <const O extends OutputDefinition | undefined = undefined>(
    sandbox: Sandbox,
    input: GeneralInput<O>,
  ) => Promise<SessionProcess<OutputType<O>>>;
}

const LIMITS: TaskLimits = { timeLimitMinutes: 40, deadlineMinutes: 30 };

function outputs(): OutputMap;
function outputs<const O extends OutputDefinition>(
  output: O,
): GeneralOutputs<O>;
function outputs<const O extends OutputDefinition, Name extends string>(
  output: O,
  name: Name,
): GeneralOutputs<O, Name>;
function outputs(output?: OutputDefinition, name = "general"): OutputMap {
  return output === undefined ? {} : { [name]: output };
}

/** Any prompt, in the working directory you give it; returns the final message, plus your `Output` when given. */
export const general: GeneralTask = {
  name: "general",
  limits: LIMITS,
  outputs,
  start: async (sandbox, input) =>
    startTask(sandbox, {
      name: "general",
      session: input.name,
      limits: LIMITS,
      agent: input.agent ?? claudeCode("sonnet"),
      skills: [],
      prompt: input.prompt,
      output: input.output,
      workingDirectory: input.workingDirectory,
      gh: undefined,
      skillsContext: input.skillsContext,
      redact: input.redact,
      completionTimeoutSeconds: input.completionTimeoutSeconds,
    }),
};
