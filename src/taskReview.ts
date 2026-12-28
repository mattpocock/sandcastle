import { claudeCode } from "./agents.js";
import type { Sandbox } from "./Sandbox.js";
import type { SessionProcess, SessionRedaction } from "./Session.js";
import { codeReview } from "./skills/codeReview.js";
import type {
  TaskAgentOptions,
  TaskLimits,
  TaskSkillsContext,
} from "./Task.js";
import type { ReviewOutputs, ReviewResult } from "./taskReviewResult.js";
import { REVIEW_RESULT } from "./taskReviewResult.js";
import { reviewPrompt } from "./taskReviewPrompt.js";
import { requireWorkingDirectory, startTask } from "./taskStart.js";

/** What `review.start` takes. */
export interface ReviewInput extends TaskAgentOptions {
  /**
   * Where the session runs: a clone of the pull request's repo, already in
   * the sandbox. Your setup puts it there before `start`, e.g. `git clone`
   * with `sandbox.exec`; the task never clones. The agent checks the pull
   * request out with `gh pr checkout` and comments with `gh`, so give it a
   * GitHub token that can read contents and write pull request comments as
   * `GH_TOKEN`, in the sandbox's env or the agent's.
   */
  readonly workingDirectory: string;
  /** The pull request's number. */
  readonly pr: number;
  /**
   * The branch the pull request merges into, e.g. `main`. `origin/<base>` is
   * code-review's fixed point. Read it with `gh pr view <pr> --json
   * baseRefName`.
   */
  readonly base: string;
  /**
   * The tickets the pull request closes, as the tracker names them (e.g.
   * `12`): the review's spec. Empty when it links none, and the Spec axis
   * reports "no spec available". On GitHub, read them with `gh pr view <pr>
   * --json closingIssuesReferences`.
   */
  readonly tickets: readonly string[];
  /** The tracker the linked tickets are read from. */
  readonly skillsContext: TaskSkillsContext;
  /** What to mask in the session's events, which `follow()` reads. Default none. */
  readonly redact?: SessionRedaction;
  /**
   * The session's name and its key in the finish report.
   * Default `"review"`. Give each of several tasks on one handle its own,
   * and its own `workingDirectory`: a start rejects a name already running
   * before it runs anything in the sandbox.
   */
  readonly name?: string;
}

/** The `review` bundled task: reads a pull request cold with `code-review`, comments once, and returns a verdict. */
export interface ReviewTask {
  /** The task's name, and its session's unless you pass `name`. */
  readonly name: "review";
  /** 30 minutes for the session; a 40-minute sandbox time limit leaves room for your setup and the report. */
  readonly limits: TaskLimits;
  /** The `Output` definitions for `verifyFinishReport`, under the session's name (`"review"` when left out). */
  readonly outputs: {
    (): ReviewOutputs;
    <Name extends string>(name: Name): ReviewOutputs<Name>;
  };
  /**
   * Rejects a missing `workingDirectory`, a `pr` that isn't a pull request
   * number, a `name` already running on the handle, or a sandbox with no
   * `gh` on its PATH, before it runs anything else in the sandbox. Then
   * installs the `code-review` skill and spawns the session (named `name`,
   * default `"review"`; Claude Code on Sonnet unless you pass `agent`) in
   * `workingDirectory`, resolving once it runs. It never clones, runs git or
   * reads the pull request itself. The prompt tells the agent to check the
   * pull request out with `gh pr checkout`, and gives `origin/<base>` as the
   * fixed point and `tickets` as the spec (or says there is none). The
   * session posts one pull request comment and never approves or merges.
   * Rejects when the sandbox's kill time leaves less room than
   * `limits.deadlineMinutes`.
   */
  readonly start: (
    sandbox: Sandbox,
    input: ReviewInput,
  ) => Promise<SessionProcess<ReviewResult>>;
}

const LIMITS: TaskLimits = { timeLimitMinutes: 40, deadlineMinutes: 30 };

function outputs(): ReviewOutputs;
function outputs<Name extends string>(name: Name): ReviewOutputs<Name>;
function outputs(name = "review"): ReviewOutputs<string> {
  return { [name]: REVIEW_RESULT };
}

/** Throws on a `pr` that isn't a pull request number, or a `base` git could read as an option. */
const checkPullRequest = (input: ReviewInput): void => {
  if (!Number.isSafeInteger(input.pr) || input.pr < 1) {
    throw new RangeError(
      `review: pr must be a pull request number, not ${input.pr}`,
    );
  }
  if (input.base === "" || input.base.startsWith("-")) {
    throw new TypeError(`review: base "${input.base}" isn't a branch name`);
  }
};

const start: ReviewTask["start"] = async (sandbox, input) => {
  const workingDirectory = requireWorkingDirectory(
    "review",
    input.workingDirectory,
  );
  checkPullRequest(input);
  return startTask(sandbox, {
    name: "review",
    session: input.name,
    limits: LIMITS,
    agent: input.agent ?? claudeCode("sonnet"),
    skills: [codeReview],
    prompt: reviewPrompt({
      pr: input.pr,
      base: input.base,
      tickets: input.tickets,
    }),
    output: REVIEW_RESULT,
    workingDirectory,
    gh: "the agent checks out the pull request and posts the review with the GitHub CLI",
    skillsContext: input.skillsContext,
    redact: input.redact,
    completionTimeoutSeconds: input.completionTimeoutSeconds,
  });
};

/** Reviews a pull request cold and returns `reviewResult`. */
export const review: ReviewTask = {
  name: "review",
  limits: LIMITS,
  outputs,
  start,
};
