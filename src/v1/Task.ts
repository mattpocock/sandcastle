import type { OutputDefinition } from "./Output.js";
import type { AgentProvider } from "./agents.js";
import type { SessionRedaction } from "./Session.js";
import type { Skill, Tracker } from "./skills/Skill.js";

export type { Tracker } from "./skills/Skill.js";

/**
 * A bundled task's own time-limit assumptions. Pass `timeLimitMinutes` to
 * `createSandbox`; `start` sets the handle's default detach deadline to
 * `deadlineMinutes` from when it was called.
 */
export interface TaskLimits {
  /** A sandbox time limit with room for the task: its deadline, your setup and the report margin. */
  readonly timeLimitMinutes: number;
  /**
   * How long the task's session may run, counted from `start`. It becomes
   * the default deadline of a later `detach()`; an explicit `deadlineMinutes`
   * there still wins. `start` rejects when the sandbox's kill time leaves
   * less room than this.
   */
  readonly deadlineMinutes: number;
}

/** What a bundled task's skills and prompt are rendered from. */
export interface TaskSkillsContext {
  /** Where the run's tickets and specs live. Its instructions win over the repo's own CLAUDE.md or AGENTS.md. */
  readonly tracker: Tracker;
}

/**
 * The agent options every bundled task's `start` takes, beside its own input.
 */
export interface TaskAgentOptions {
  /**
   * The agent and model the task's session runs, from a built-in agent
   * factory (`claudeCode()`, `codex()`, `cursor()`, `opencode()`,
   * `copilot()`, `pi()`), or `fakeAgent()` from `/v1/testing` in tests.
   * Default: Claude Code on the task's own model (Sonnet for `general`
   * and `review`, Opus for `implement`). Give the agent env of its
   * own, such as the `GH_TOKEN` it pushes with, through the factory:
   * `claudeCode("opus", { env })`.
   * The task's skills are installed where Claude Code reads them, and its
   * prompt is the same whichever agent runs it. `start` rejects an agent not
   * made by a built-in factory before it runs anything in the sandbox.
   */
  readonly agent?: AgentProvider;
  /**
   * Once the task's output closing tag has appeared, how long the agent may
   * stay silent before its process is stopped and the session counts as
   * done. Default 60, the session's own default. `start` rejects a value
   * that isn't a positive number before it runs anything in the sandbox.
   */
  readonly completionTimeoutSeconds?: number;
}

/** What a task hands the bundled task contract (`startTask`) to start it. Internal. */
export interface TaskRun<O extends OutputDefinition | undefined> {
  /** The task's name, in its errors. */
  readonly name: string;
  /**
   * The session's name and its key in the finish report, from
   * the input's `name`; `undefined` is the task's name.
   */
  readonly session: string | undefined;
  readonly limits: TaskLimits;
  readonly agent: AgentProvider;
  readonly skills: readonly Skill[];
  /** The task's own prompt, before the parts every task adds. */
  readonly prompt: string;
  readonly output: O | undefined;
  /** Where the session runs, as the caller set it up; `undefined` is the sandbox's working directory. */
  readonly workingDirectory: string | undefined;
  /**
   * What the task needs the GitHub CLI for, in its error when the sandbox has
   * no `gh`; `undefined` when it doesn't need it.
   */
  readonly gh: string | undefined;
  readonly skillsContext: TaskSkillsContext;
  readonly redact: SessionRedaction | undefined;
  readonly completionTimeoutSeconds: number | undefined;
}
