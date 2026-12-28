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
