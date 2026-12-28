// The review task's own prompt. code-review reports two axes and leaves the
// verdict open on purpose; the task owns the verdict, the single PR comment
// and the `reviewResult` it hands back. The task never runs git or `gh`
// itself: the prompt has the agent check the pull request out, and the
// caller gives its base and linked tickets.

/** What the prompt is written from. */
export interface ReviewPromptInput {
  readonly pr: number;
  /** The branch the pull request merges into. */
  readonly base: string;
  /** The tickets it closes, as the tracker names them. */
  readonly tickets: readonly string[];
}

const checkoutStep = ({ pr, base }: ReviewPromptInput): string =>
  `First, in your working directory, which holds the repository, check out pull request #${pr} with \`gh pr checkout ${pr}\`, and fetch its base with \`git fetch origin ${base}\`. If either fails, stop, with \`blocked\`.`;

const specLine = (tickets: readonly string[]): string =>
  tickets.length === 0
    ? 'There is no spec: the pull request links no ticket, so skip the Spec sub-agent and report "no spec available" for that axis.'
    : `The spec is the ticket the pull request closes: ${tickets.map((ticket) => `\`${ticket}\``).join(", ")}. Fetch it with the issue tracker instructions below.`;

const VERDICT_RULE =
  "Then decide one verdict for the whole pull request. It is `changes-requested` when the Standards axis found any hard violation of a documented standard, or the Spec axis found a requirement that is missing, partial or implemented wrongly. Otherwise it is `approve`: smells, judgement calls and scope creep alone don't request changes.";

const commentRule = (pr: number): string =>
  `Post the aggregated review, with the verdict on its first line, as exactly one comment on pull request #${pr}: write it to a file outside the repository and run \`gh pr comment ${pr} --body-file <file>\` once. Never post a second comment, never approve or request changes with \`gh pr review\`, and never merge. Don't edit, commit or push any code.`;

const RESULT_SHAPE =
  'Your result is `{"verdict": "approve" | "changes-requested", "comments": [...], "summary": "..."}`. `comments` holds every finding behind a `changes-requested` verdict, one self-contained string each that names its axis, the file and what to change, so a fresh session can act on it without this review; it is empty when you approve. `summary` is the review\'s one-line summary.';

/** `/code-review` with the checkout, the fixed point and the spec given, then the task's verdict, comment and result rules. */
export const reviewPrompt = (input: ReviewPromptInput): string =>
  [
    `/code-review ${checkoutStep(input)} The fixed point is \`origin/${input.base}\`: review the diff between it and \`HEAD\`, pull request #${input.pr}'s branch once it's checked out. ${specLine(input.tickets)} Run the Standards and Spec sub-agents with the Agent tool, as the skill says.`,
    VERDICT_RULE,
    commentRule(input.pr),
    RESULT_SHAPE,
  ].join("\n\n");
