import { randomUUID } from "node:crypto";
import { claudeCode } from "./agents.js";
import type { ImplementOutputs, ImplementResult } from "./implementResult.js";
import { IMPLEMENT_RESULT } from "./implementResult.js";
import type { Sandbox } from "./Sandbox.js";
import type { SessionProcess, SessionRedaction } from "./Session.js";
import { MIRRORED_SKILLS } from "./skills/mirroredSkills.js";
import type {
  TaskAgentOptions,
  TaskLimits,
  TaskSkillsContext,
} from "./Task.js";
import { implementPrompt } from "./taskImplementPrompt.js";
import { requireWorkingDirectory, startTask } from "./taskStart.js";

/** What every `implement` round takes. */
export interface ImplementCommon extends TaskAgentOptions {
  /**
   * Where the session runs: the repo, already in the sandbox. Your setup puts
   * it there before `start`, e.g. `git clone` with `sandbox.exec`; the task
   * never clones. Relative paths resolve against the sandbox's working
   * directory. The agent pushes and opens the PR with `gh`, so give it a
   * GitHub token that can write contents and pull requests as `GH_TOKEN`, in
   * the sandbox's env or the agent's (`claudeCode("opus", { env })`).
   */
  readonly workingDirectory: string;
  /** The tracker the ticket is fetched from; it's rendered into the skills and the prompt. */
  readonly skillsContext: TaskSkillsContext;
  /** What to mask in the session's events, which `follow()` reads. Default none. */
  readonly redact?: SessionRedaction;
  /**
   * The session's name and its key in the finish report.
   * Default `"implement"`. Give each of several tasks on one handle its own,
   * and its own `workingDirectory`: a start rejects a name already running
   * before it runs anything in the sandbox.
   */
  readonly name?: string;
}

/** The work: a ticket reference, or a prompt in your words. Exactly one. */
export type ImplementWork =
  | {
      /** The ticket to implement, as the tracker names it, e.g. `42`. */
      readonly ticket: string;
      readonly prompt?: never;
    }
  | {
      /** The work, in your words, when there's no ticket. */
      readonly prompt: string;
      readonly ticket?: never;
    };

/** A first round on a new branch, or a later round on an existing one. */
export type ImplementRound =
  | {
      /** Leave it out to create a new branch. */
      readonly branch?: undefined;
      /**
       * The branch the new branch starts from, fetched from `origin` by the
       * agent, and the one its PR targets, e.g. a feature branch. Leave it
       * out to branch from the commit checked out in `workingDirectory` and
       * target the repo's default branch. A base the remote doesn't have
       * ends the session `blocked`.
       */
      readonly base?: string;
      readonly feedback?: never;
    }
  | {
      /** An existing branch on `origin` to work on, e.g. the one round 1 reported. The agent fetches and switches to it. */
      readonly branch: string;
      /** An existing branch keeps its PR's base. */
      readonly base?: never;
      /**
       * The review's comments, for round 2: pass `ReviewResult.comments` as
       * it is, or your own text. The session is a fresh one on `branch`,
       * with these in its prompt; nothing is resumed.
       */
      readonly feedback?: string | readonly string[];
    };

/** What `implement.start` takes. */
export type ImplementInput = ImplementCommon & ImplementWork & ImplementRound;

/** The `implement` bundled task: a ticket in, a PR out, never merged. Claude Code on Opus unless you pass `agent`. */
export interface ImplementTask {
  /** The task's name, and its session's unless you pass `name`. */
  readonly name: "implement";
  /** 90 minutes for the session; a 100-minute sandbox time limit leaves room for your setup and the report. */
  readonly limits: TaskLimits;
  /** The `Output` definitions for `verifyFinishReport`, under the session's name (`"implement"` when left out). */
  readonly outputs: {
    (): ImplementOutputs;
    <Name extends string>(name: Name): ImplementOutputs<Name>;
  };
  /**
   * Rejects a missing `workingDirectory`, a `name` already running on the
   * handle, or a sandbox with no `gh` on its PATH, before it runs anything
   * else in the sandbox. Then installs the `implement`, `tdd`,
   * `codebase-design`, `code-review` and `pr` skills, and spawns the session
   * (named `name`, default `"implement"`) in `workingDirectory`, resolving
   * once it runs. It never clones or runs git itself. The prompt starts with
   * `/implement` and the ticket (or your prompt), tells the agent to create
   * its branch from `base` (or check out `branch`), and asks it to push and
   * open or update a PR against `base` or the default branch, never merging
   * it. Rejects when the sandbox's kill time leaves less room than
   * `limits.deadlineMinutes`.
   */
  readonly start: (
    sandbox: Sandbox,
    input: ImplementInput,
  ) => Promise<SessionProcess<ImplementResult>>;
}

const LIMITS: TaskLimits = { timeLimitMinutes: 100, deadlineMinutes: 90 };

const SKILLS = Object.values(MIRRORED_SKILLS);

/** A new branch's name: `sandcastle/implement-<ticket>-<random>`. */
const newBranchName = (input: ImplementInput): string => {
  const id = randomUUID().slice(0, 8);
  const ticket =
    input.ticket === undefined
      ? ""
      : input.ticket
          .toLowerCase()
          .replaceAll(/[^a-z0-9]+/gu, "-")
          .replaceAll(/^-+|-+$/gu, "");
  return ticket === ""
    ? `sandcastle/implement-${id}`
    : `sandcastle/implement-${ticket}-${id}`;
};

/** Throws when git could read `name` as an option. */
const checkBranchName = (field: string, name: string | undefined): void => {
  if (name !== undefined && (name === "" || name.startsWith("-"))) {
    throw new TypeError(`implement: ${field} "${name}" isn't a branch name`);
  }
};

const start: ImplementTask["start"] = async (sandbox, input) => {
  const workingDirectory = requireWorkingDirectory(
    "implement",
    input.workingDirectory,
  );
  checkBranchName("branch", input.branch);
  const base = input.branch === undefined ? input.base : undefined;
  checkBranchName("base", base);
  return startTask(sandbox, {
    name: "implement",
    session: input.name,
    limits: LIMITS,
    agent: input.agent ?? claudeCode("opus"),
    skills: SKILLS,
    prompt: implementPrompt({
      work:
        input.ticket === undefined
          ? { prompt: input.prompt }
          : { ticket: input.ticket },
      branch: input.branch ?? newBranchName(input),
      newBranch: input.branch === undefined,
      base,
      feedback: input.feedback,
    }),
    output: IMPLEMENT_RESULT,
    workingDirectory,
    gh: "the agent opens its pull request with the GitHub CLI",
    skillsContext: input.skillsContext,
    redact: input.redact,
    completionTimeoutSeconds: input.completionTimeoutSeconds,
  });
};

function outputs(): ImplementOutputs;
function outputs<Name extends string>(name: Name): ImplementOutputs<Name>;
function outputs(name = "implement"): ImplementOutputs<string> {
  return { [name]: IMPLEMENT_RESULT };
}

/** Implements a ticket on a branch and opens or updates its PR; never merges. */
export const implement: ImplementTask = {
  name: "implement",
  limits: LIMITS,
  outputs,
  start,
};
