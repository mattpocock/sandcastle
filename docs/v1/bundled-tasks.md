# Bundled tasks (v1)

> Pre-release: `@ai-hero/sandcastle/v1/tasks` is the v1 API, and it may still change.

Bundled tasks are ready-made jobs you start on a sandbox handle: `implement` turns a ticket into a PR, `review` reviews a PR, and `general` runs a prompt. Each has `start(sandbox, input)`, which sets the repo up and resolves once its one session runs, `outputs` for `verifyFinishReport`, and `limits`, the time it assumes it has.

The sandbox needs `node` (for the session supervisor), `git`, the agent's CLI, and the GitHub CLI `gh`: `implement` and `review` read or open pull requests with it. Not every image has `gh` (Daytona's default doesn't), so those two reject before they clone anything when it's missing. Bake it into your image or snapshot. `githubToken` reaches every git command that talks to the remote, so a private repo works the same as a public one.

## implement

`implement` takes a `ticket` (as the tracker names it, e.g. `42`) or a `prompt` in your words, and opens a PR for it. It clones `repo`, creates `sandcastle/implement-<ticket>-<random>` from `base` (or the default branch), installs the `implement`, `tdd`, `codebase-design`, `code-review` and `pr` skills, runs `setup`, and starts one session, Claude Code on Opus by default. The agent pushes and opens or updates a PR against `base`, and never merges it.

It ends with `implementResult`: a `status` (`pr-opened`, `pr-updated`, `no-changes` or `blocked`), the `branch` the work is on, the `pr` when there is one, and a `summary`.

For a second round on the same work, pass the `branch` round 1 reported and the review's comments as `feedback`. That round is a fresh session on that branch, with the comments in its prompt. Nothing is resumed.

`implement.limits` is `{ timeLimitMinutes: 100, deadlineMinutes: 90 }`.

## review

`review` reads a pull request cold. It clones `repo`, checks out the PR's branch, installs the `code-review` skill, runs `setup`, and starts one session, Claude Code on Sonnet by default. The prompt gives the PR's base as the fixed point and the tickets it closes as the spec. The agent posts one PR comment, and never approves or merges.

It ends with `reviewResult`: a `verdict` (`approve` or `changes-requested`), the `comments` behind it (one self-contained string each, ready to pass as `implement`'s `feedback`), and a `summary`.

`review.limits` is `{ timeLimitMinutes: 40, deadlineMinutes: 30 }`.

## general

`general` runs any `prompt`, in a clone of `repo` when you give one (with `githubToken` for a private repo), or with no repo at all. It installs no skills, and runs Claude Code on Sonnet by default. Its result is the final message. Pass an `Output` as `output` to get typed JSON or text back as well, and pass the same one to `general.outputs(output)` when you verify a finish report.

`general.limits` is `{ timeLimitMinutes: 40, deadlineMinutes: 30 }`.

## Implement, review, fix

The tasks compose in your own code. This one builds a ticket, reviews its PR, and runs one round 2 for the review's comments, all on one held handle:

```ts
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { daytona } from "@ai-hero/sandcastle/v1/sandboxes/daytona";
import { implement, review } from "@ai-hero/sandcastle/v1/tasks";

const common = {
  repo: "acme/widgets",
  githubToken: process.env.GITHUB_TOKEN ?? "",
  skillsContext: { tracker: { kind: "github" } },
  setup: ["npm ci"],
} as const;

await using sandbox = await createSandbox({
  provider: daytona(),
  env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "" },
  timeLimitMinutes: 240,
});

// Round 1: the ticket in, a PR out.
const building = await implement.start(sandbox, { ...common, ticket: "42" });
const built = await building.wait();

if (built.output.pr !== undefined) {
  // A cold review of the PR. Each start after the first gets its own name,
  // so it clones into its own directory.
  const reviewing = await review.start(sandbox, {
    ...common,
    pr: built.output.pr.number,
    name: "review-42",
  });
  const reviewed = await reviewing.wait();

  // Round 2: a fresh session on the same branch, given the review's comments.
  if (reviewed.output.verdict === "changes-requested") {
    const fixing = await implement.start(sandbox, {
      ...common,
      ticket: "42",
      branch: built.output.branch,
      feedback: reviewed.output.comments,
      name: "implement-42-fixes",
    });
    await fixing.wait();
  }
}
```

To run the steps across a serverless or queue-driven workflow instead, detach after each `start`, verify the finish report with that task's `outputs`, and reattach for the next step.

## Options every task takes

- `agent`: the agent the session runs, from a built-in agent factory (`claudeCode()`, `codex()`, and so on). Default: Claude Code on the task's own model.
- `completionTimeoutSeconds`: how long the agent may stay silent after its output's closing tag before it's stopped. Default 60.
- `setup`: commands run in the clone, in order, before the session. The first failure rejects.
- `redact`: what to mask in the session's events, which `follow()` reads.
- `name`: the session's name and its key in the finish report. Several tasks run side by side on one handle when each start has its own: a start rejects a name already running, and a name other than the task's own is also the directory it clones into. Pass the same name to `outputs`.

Every `start` rejects, before it clones anything, when the sandbox's kill time leaves less room than the task's `deadlineMinutes`. Pass `timeLimitMinutes` to `createSandbox` with room for every task you start on it.

## Reading a session's transcript

Sandcastle doesn't send a session's transcript anywhere. The agent's own transcript is a file in the sandbox, there until the sandbox closes, so read it with `readTextFile` before you close it. Claude Code writes one JSONL file per session, named by the `sessionId` on the session's result:

```ts
import type { Sandbox } from "@ai-hero/sandcastle/v1";
import { claudeCode, createSandbox } from "@ai-hero/sandcastle/v1";
import { daytona } from "@ai-hero/sandcastle/v1/sandboxes/daytona";

/** Claude Code's transcript of a session, read from the sandbox; `null` when it isn't there. */
export const readTranscript = async (
  sandbox: Sandbox,
  sessionId: string,
): Promise<string | null> => {
  // Claude Code writes ~/.claude/projects/<its directory, encoded>/<sessionId>.jsonl.
  const { stdout } = await sandbox.exec({
    command: `ls "$HOME"/.claude/projects/*/${sessionId}.jsonl`,
    allowFailure: true,
  });
  const file = stdout.split("\n")[0] ?? "";
  return file === "" ? null : sandbox.readTextFile({ path: file });
};

const sandbox = await createSandbox({
  provider: daytona(),
  env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "" },
});
const result = await sandbox.session({
  agent: claudeCode("opus"),
  prompt: "Fix the failing test.",
});
const transcript =
  result.sessionId === undefined
    ? null
    : await readTranscript(sandbox, result.sessionId);
await sandbox.close();

console.log(transcript?.split("\n").length);
```

- **After a detach**, the finish report has the id: reattach, pass `readTranscript` the `sessionId` in `report.data.sessions[<name>]`, then close the sandbox.
- **It isn't redacted.** A session's `redact` masks only the events `follow()` reads, so mask the transcript yourself before you store it.
- **Other agents** keep their transcripts where their own CLI puts them (Codex under `~/.codex/sessions/`, for example). Read those the same way.
