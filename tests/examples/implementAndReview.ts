import { createSandbox } from "@ai-hero/sandcastle/v1";
import { daytona } from "@ai-hero/sandcastle/v1/sandboxes/daytona";
import { implement, review } from "@ai-hero/sandcastle/v1/tasks";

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
