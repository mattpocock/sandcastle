import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { expandUnderLeastPrivilegeGh } from "../../tests/helpers/leastPrivilegeGh.ts";

// The agent workflows run with a least-privilege GITHUB_TOKEN: `contents` and
// `pull-requests` only (.github/workflows/agent-*.yml). Each prompt here must
// expand under it, or the run aborts before the agent starts (#1551).

const SANDCASTLE_DIR = path.resolve(import.meta.dirname, "..");

/** Every prompt under .sandcastle/ with a shell expression in it. */
const promptFiles = (): string[] =>
  readdirSync(SANDCASTLE_DIR, { recursive: true, encoding: "utf8" })
    .filter(
      (file) =>
        file.endsWith(".md") &&
        !file.startsWith("worktrees") &&
        !file.includes("node_modules"),
    )
    .filter((file) =>
      readFileSync(path.join(SANDCASTLE_DIR, file), "utf8").includes("!`"),
    );

describe("agent workflow prompts under a least-privilege GitHub token", () => {
  it("finds the update-branch prompt", () => {
    expect(promptFiles()).toContain(
      path.join("agent-workflows", "update-branch", "prompt.md"),
    );
  });

  it.each(promptFiles())(
    "%s expands without reading checks or workflow runs",
    async (file) => {
      const prompt = await expandUnderLeastPrivilegeGh(
        path.join(SANDCASTLE_DIR, file),
      );

      expect(prompt).toBeDefined();
    },
    30_000,
  );
});
