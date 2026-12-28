import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Sandbox } from "@ai-hero/sandcastle/v1";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import type { FakeSandboxProvider } from "@ai-hero/sandcastle/v1/testing";
import { fakeSandbox } from "@ai-hero/sandcastle/v1/testing";
import { general, implement, review } from "@ai-hero/sandcastle/v1/tasks";
import { bareRepo, pathWithout, stubClaude } from "./helpers/taskWorld.js";

// The bundled tasks that read or open pull requests need the GitHub CLI in
// the sandbox, and not every image has it. On the fake sandbox with no `gh`
// on its PATH, they reject before they clone, push or spawn anything. POSIX
// only, like the other task tests.

const TOKEN = "ghs_ghpreflighttesttoken0123456789";

const GITHUB = { tracker: { kind: "github" } } as const;

const OK = [
  JSON.stringify({ type: "system", subtype: "init", session_id: "s" }),
  JSON.stringify({ type: "result", is_error: false, result: "ok" }),
];

describe.skipIf(process.platform === "win32")(
  "the bundled tasks' gh preflight (v1)",
  { timeout: 30_000 },
  () => {
    let rootDir = "";
    let provider: FakeSandboxProvider = fakeSandbox();
    let origin = "";

    beforeEach(async () => {
      rootDir = await mkdtemp(path.join(tmpdir(), "sandcastle-v1-gh-"));
      provider = fakeSandbox({ rootDir: path.join(rootDir, "sandboxes") });
      origin = await bareRepo(rootDir);
    });

    afterEach(async () => {
      await provider.closeAll();
      await rm(rootDir, { recursive: true, force: true });
    });

    /** A sandbox with a stub `claude`, and no `gh`, on its PATH. */
    const withoutGh = async (): Promise<Sandbox> => {
      const agentDir = path.join(rootDir, "agent");
      const claude = await stubClaude(agentDir, OK);
      await rm(path.join(agentDir, "bin", "gh"));
      return createSandbox({
        provider,
        env: { PATH: await pathWithout(rootDir, "gh", claude.env.PATH) },
        timeLimitMinutes: implement.limits.timeLimitMinutes,
      });
    };

    const work = async (sandbox: Sandbox): Promise<string[]> =>
      readdir(path.join(provider.pathOf(sandbox.sandboxId), "work"));

    it.each([
      {
        name: "implement",
        start: async (sandbox: Sandbox) =>
          implement.start(sandbox, {
            repo: origin,
            githubToken: TOKEN,
            skillsContext: GITHUB,
            ticket: "42",
          }),
      },
      {
        name: "review",
        start: async (sandbox: Sandbox) =>
          review.start(sandbox, {
            repo: origin,
            githubToken: TOKEN,
            skillsContext: GITHUB,
            pr: 5,
          }),
      },
    ])("$name rejects before it clones", async ({ name, start }) => {
      const sandbox = await withoutGh();

      await expect(start(sandbox)).rejects.toThrow(
        new RegExp(`^${name}: the sandbox has no \`gh\` on its PATH`, "u"),
      );
      await expect(work(sandbox)).resolves.toStrictEqual([]);
    });

    it("general starts without gh", async () => {
      const sandbox = await withoutGh();

      const generic = await general.start(sandbox, {
        prompt: "Say ok.",
        skillsContext: GITHUB,
      });
      await expect(generic.wait()).resolves.toMatchObject({
        finalMessage: "ok",
      });
    });
  },
);
