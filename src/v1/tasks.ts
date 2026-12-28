/**
 * Sandcastle's bundled tasks (pre-release, expect the API to change).
 * Imported as `@ai-hero/sandcastle/v1/tasks`. Each task is a self-contained
 * prompt with a typed output: `start(sandbox, input)` writes its skills into
 * the sandbox and resolves once its one session runs in `workingDirectory`,
 * `outputs` is for `verifyFinishReport`, and `limits` holds its own
 * time-limit assumptions. A task never clones: your setup puts the code in
 * the sandbox first (e.g. `git clone` with `sandbox.exec`), and the task's
 * git steps are in its prompt, for the agent. Several tasks run side by side
 * on one handle: give each start its own `name`, which names its session and
 * its key in the finish report (pass the same name to `outputs`), and its own
 * `workingDirectory`. The types they take and return are re-exported here
 * too;
 * they're the same ones `@ai-hero/sandcastle/v1` exports.
 *
 * @packageDocumentation
 */

export { general } from "./taskGeneral.js";
export type {
  GeneralInput,
  GeneralOutputs,
  GeneralTask,
} from "./taskGeneral.js";
export type {
  ImplementOutputs,
  ImplementResult,
} from "./implementResult.js";
export { implement } from "./taskImplement.js";
export type {
  ImplementCommon,
  ImplementInput,
  ImplementRound,
  ImplementTask,
  ImplementWork,
} from "./taskImplement.js";
export { review } from "./taskReview.js";
export type { ReviewInput, ReviewTask } from "./taskReview.js";
export type { ReviewOutputs, ReviewResult } from "./taskReviewResult.js";
export type {
  TaskAgentOptions,
  TaskLimits,
  TaskSkillsContext,
  Tracker,
} from "./Task.js";
export type {
  OutputDefinition,
  OutputObjectDefinition,
  OutputStringDefinition,
} from "./Output.js";
export type { OutputMap } from "./FinishReport.js";
export type { ExecOptions, ExecResult, Sandbox } from "./Sandbox.js";
export type { AgentName, AgentProvider } from "./agents.js";
export type {
  AgentStreamEvent,
  OutputType,
  SessionContextWindow,
  SessionExitReason,
  SessionOptions,
  SessionProcess,
  SessionRedaction,
  SessionResult,
  SessionUsage,
} from "./Session.js";
