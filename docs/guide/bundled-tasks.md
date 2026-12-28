# Bundled tasks

> Pre-release: `@ai-hero/sandcastle/tasks` may still change.

Bundled tasks are ready-made jobs you start on a sandbox handle: `implement` turns a ticket into a PR, `review` reviews a PR, and `general` runs a prompt. Each one is a self-contained prompt with a typed output. It has `start(sandbox, input)`, which writes the task's skills into the sandbox and resolves once its one session runs in your `workingDirectory`, `outputs` for `verifyFinishReport`, and `limits`, the time it assumes it has.

A task never clones, fetches or checks anything out itself. Getting the code into the sandbox is your setup step: clone it with `sandbox.exec` (and install its dependencies) before you call `start`, then pass the directory you cloned into as `workingDirectory`. Relative paths resolve against the sandbox's working directory. The git steps a task needs, such as creating `implement`'s branch or checking out `review`'s pull request, are in its prompt, for the agent to run.

The sandbox needs `node` (for the session supervisor), `git`, the agent's CLI, and the GitHub CLI `gh`: the agents of `implement` and `review` push, open, check out and comment on pull requests with it. Not every image has `gh` (Daytona's default doesn't), so those two reject before they start a session when it's missing. Bake it into your image or snapshot. The agent needs a GitHub token as `GH_TOKEN`: put it in the sandbox's `env`, or in the agent's own (`claudeCode("opus", { env: { GH_TOKEN } })`). Run `gh auth setup-git` in your setup so `git push` uses it too.

## implement

`implement` takes a `ticket` (as the tracker names it, e.g. `42`) or a `prompt` in your words, and opens a PR for it. It installs the `implement`, `tdd`, `codebase-design`, `code-review` and `pr` skills and starts one session in `workingDirectory`, Claude Code on Opus by default. The prompt tells the agent to create `sandcastle/implement-<ticket>-<random>`: from the commit checked out in `workingDirectory`, or from `base`'s tip on `origin` (`git fetch origin <base>`, then `git switch --create <branch> FETCH_HEAD`). The agent pushes and opens or updates a PR against `base` (or the default branch), and never merges it. If its git steps fail, as for a `base` the remote doesn't have, it stops `blocked`.

It ends with `implementResult`: a `status` (`pr-opened`, `pr-updated`, `no-changes` or `blocked`), the `branch` the work is on, the `pr` when there is one, and a `summary`.

For a second round on the same work, pass the `branch` round 1 reported and the review's comments as `feedback`. That round is a fresh session told to fetch and switch to that branch, with the comments in its prompt. Nothing is resumed.

`implement.limits` is `{ timeLimitMinutes: 100, deadlineMinutes: 90 }`.

## review

`review` reads a pull request cold. You give it the PR's number as `pr`, the branch it merges into as `base`, and the tickets it closes as `tickets` (as the tracker names them; `[]` when it links none). On GitHub, `gh pr view <pr> --json baseRefName,closingIssuesReferences` reads both. It installs the `code-review` skill and starts one session in `workingDirectory`, Claude Code on Sonnet by default. The prompt tells the agent to check the PR out with `gh pr checkout <pr>`, gives `origin/<base>` as the fixed point and the tickets as the spec (or says there is none). The agent posts one PR comment, and never approves or merges.

It ends with `reviewResult`: a `verdict` (`approve` or `changes-requested`), the `comments` behind it (one self-contained string each, ready to pass as `implement`'s `feedback`), and a `summary`.

`review.limits` is `{ timeLimitMinutes: 40, deadlineMinutes: 30 }`.

## general

`general` runs any `prompt`, in `workingDirectory` when you give one (a repo you cloned, say), or in the sandbox's working directory. It installs no skills, and runs Claude Code on Sonnet by default. Its result is the final message. Pass an `Output` as `output` to get typed JSON or text back as well, and pass the same one to `general.outputs(output)` when you verify a finish report.

`general.limits` is `{ timeLimitMinutes: 40, deadlineMinutes: 30 }`.

## Implement, review, fix

The tasks compose in your own code. This one clones the repo, builds a ticket, reviews its PR, and runs one round 2 for the review's comments, all on one held handle:

```ts
import { createSandbox } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
import { implement, review } from "@ai-hero/sandcastle/tasks";

await using sandbox = await createSandbox({
  provider: daytona(),
  env: {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "",
    // The agents push, open the PR and comment with `gh`, which reads GH_TOKEN.
    GH_TOKEN: process.env.GITHUB_TOKEN ?? "",
  },
  timeLimitMinutes: 240,
});

// Your setup: the tasks never clone, so put the code in the sandbox first.
// `gh auth setup-git` lets git push with GH_TOKEN, so a private repo works too.
await sandbox.exec({
  command: "gh auth setup-git && gh repo clone acme/widgets widgets",
});
await sandbox.exec({ command: "npm ci", workingDirectory: "widgets" });

const common = {
  workingDirectory: "widgets",
  skillsContext: { tracker: { kind: "github" } },
} as const;

// Round 1: the ticket in, a PR out, against the default branch.
const building = await implement.start(sandbox, { ...common, ticket: "42" });
const built = await building.wait();

if (built.output.pr !== undefined) {
  // A cold review of the PR. You give it the PR's base and the tickets it
  // closes; the agent checks the PR out.
  const reviewing = await review.start(sandbox, {
    ...common,
    pr: built.output.pr.number,
    base: "main",
    tickets: ["42"],
  });
  const reviewed = await reviewing.wait();

  // Round 2: a fresh session on the same branch, given the review's comments.
  if (reviewed.output.verdict === "changes-requested") {
    const fixing = await implement.start(sandbox, {
      ...common,
      ticket: "42",
      branch: built.output.branch,
      feedback: reviewed.output.comments,
    });
    await fixing.wait();
  }
}
```

To run the steps across a serverless or queue-driven workflow instead, detach after each `start`, verify the finish report with that task's `outputs`, and reattach for the next step. [Run tasks from a serverless API with Inngest](./inngest.md) scaffolds an app that does it for one task.

## Options every task takes

- `workingDirectory`: where the session runs, as your setup left it. Required for `implement` and `review`; `general` defaults to the sandbox's working directory.
- `agent`: the agent the session runs, from a built-in agent factory (`claudeCode()`, `codex()`, and so on). Default: Claude Code on the task's own model.
- `completionTimeoutSeconds`: how long the agent may stay silent after its output's closing tag before it's stopped. Default 60.
- `redact`: what to mask in the session's events, which `follow()` reads.
- `name`: the session's name and its key in the finish report. Pass the same name to `outputs`. Several tasks run side by side on one handle when each start has its own name: a start rejects a name already running. Give each its own `workingDirectory` too, a clone of its own, so two agents never share a working tree.

Every `start` rejects, before it starts a session, when the sandbox's kill time leaves less room than the task's `deadlineMinutes`. Pass `timeLimitMinutes` to `createSandbox` with room for your setup and every task you start on it.

## Reading a session's transcript

Sandcastle doesn't send a session's transcript anywhere. The agent's own transcript is a file in the sandbox, there until the sandbox closes, so read it with `readTextFile` before you close it. Claude Code writes one JSONL file per session, named by the `sessionId` on the session's result:

```ts
import type { Sandbox } from "@ai-hero/sandcastle";
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";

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
