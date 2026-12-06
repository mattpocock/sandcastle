import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { expandUnderLeastPrivilegeGh } from "./helpers/leastPrivilegeGh.js";
import { createTempGitRepo, runCli } from "./helpers/runCli.js";

// A template scaffolded for GitHub Issues runs `gh` in its prompts' shell
// expressions. The token .env.example asks for has no checks or actions
// access, so none of them may read checks or workflow runs (#1551).

const TEMPLATES = [
  "blank",
  "simple-loop",
  "sequential-reviewer",
  "parallel-planner",
  "parallel-planner-with-review",
] as const;

describe("templates scaffolded for GitHub Issues", () => {
  let repo: { readonly dir: string; readonly cleanup: () => void };

  beforeEach(() => {
    repo = createTempGitRepo();
  });

  afterEach(() => {
    repo.cleanup();
  });

  it.each(TEMPLATES)(
    "%s: every prompt expands without reading checks or workflow runs",
    async (template) => {
      const result = await runCli(
        [
          "init",
          "--sandbox",
          "docker",
          "--agent",
          "claude-code",
          "--issue-tracker",
          "github-issues",
          "--create-label",
          "false",
          "--template",
          template,
          "--build-image",
          "false",
          "--install-template-deps",
          "false",
        ],
        { cwd: repo.dir },
      );
      expect(result).toMatchObject({ exitCode: 0 });

      const configDir = join(repo.dir, ".sandcastle");
      const prompts = readdirSync(configDir)
        .filter((file) => file.endsWith(".md"))
        .map((file) => join(configDir, file))
        .filter((file) => readFileSync(file, "utf8").includes("!`"));
      expect(prompts).not.toHaveLength(0);

      await expect(
        Promise.all(
          prompts.map(async (prompt) => expandUnderLeastPrivilegeGh(prompt)),
        ),
      ).resolves.not.toContain(undefined);
    },
    60_000,
  );
});
