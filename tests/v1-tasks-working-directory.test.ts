import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecOptions, Sandbox } from "@ai-hero/sandcastle/v1";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import type { FakeSandboxProvider } from "@ai-hero/sandcastle/v1/testing";
import { fakeAgent, fakeSandbox } from "@ai-hero/sandcastle/v1/testing";
import { general, implement, review } from "@ai-hero/sandcastle/v1/tasks";
import { bareRepo, spied, stubClaude } from "./helpers/taskWorld.js";

// Bundled tasks are self-contained prompts: they never clone. The caller's
// setup puts the code in the sandbox (here, a `git clone` of a local bare
// repo with `sandbox.exec`), then starts the task in that `workingDirectory`.
// The task runs nothing of git's itself: its git steps are in the prompt, for
// the agent. On the fake sandbox with a stub `claude` that records its prompt
// and working directory. POSIX only, like the other task tests.

const GITHUB = { tracker: { kind: "github" } } as const;

const init = (sessionId: string): string =>
  JSON.stringify({ type: "system", subtype: "init", session_id: sessionId });

const result = (text: string): string =>
  JSON.stringify({ type: "result", is_error: false, result: text });

const IMPLEMENTED = `Opened the PR.\n<implementResult>${JSON.stringify({
  status: "pr-opened",
  branch: "b",
  pr: { number: 7, url: "https://github.com/o/widgets/pull/7" },
  summary: "Added the widget.",
})}</implementResult>`;

const REVIEWED = `Posted.\n<reviewResult>${JSON.stringify({
  verdict: "approve",
  comments: [],
  summary: "Fine.",
})}</reviewResult>`;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

/** Whether any of `calls` clones a repo. */
const cloned = (calls: readonly ExecOptions[]): boolean =>
  calls.some((call) => /\bgit\b.*\bclone\b/u.test(call.command));

describe.skipIf(process.platform === "win32")(
  "bundled tasks in the caller's working directory (v1)",
  () => {
    let rootDir = "";
    let provider: FakeSandboxProvider = fakeSandbox();
    let origin = "";

    beforeEach(async () => {
      rootDir = await mkdtemp(path.join(tmpdir(), "sandcastle-v1-workdir-"));
      provider = fakeSandbox({ rootDir: path.join(rootDir, "sandboxes") });
      origin = await bareRepo(rootDir);
    });

    afterEach(async () => {
      await provider.closeAll();
      await rm(rootDir, { recursive: true, force: true });
    });

    const workOf = (sandbox: Sandbox, ...rest: string[]): string =>
      path.join(provider.pathOf(sandbox.sandboxId), "work", ...rest);

    /** A sandbox whose agent prints `lines`, with the repo cloned into `checkout` by the caller's setup. */
    const world = async (
      timeLimitMinutes: number,
      lines: readonly string[],
    ) => {
      const claude = await stubClaude(path.join(rootDir, "agent"), lines);
      const sandbox = await createSandbox({
        provider,
        env: claude.env,
        timeLimitMinutes,
      });
      await sandbox.exec({ command: `git clone --quiet ${origin} checkout` });
      const calls: ExecOptions[] = [];
      return { claude, sandbox, spy: spied(sandbox, calls), calls };
    };

    it("general runs in the given workingDirectory and never clones", async () => {
      const { claude, sandbox, spy, calls } = await world(
        general.limits.timeLimitMinutes,
        [init("s-general"), result("DONE")],
      );

      const spawned = await general.start(spy, {
        prompt: "Read the README, then say DONE.",
        workingDirectory: "checkout",
        skillsContext: GITHUB,
      });
      const done = await spawned.wait();

      expect(done.finalMessage).toBe("DONE");
      await expect(claude.read("agent-cwd.txt")).resolves.toBe(
        `${await realpath(workOf(sandbox, "checkout"))}\n`,
      );
      expect(cloned(calls)).toBe(false);
      await expect(readdir(workOf(sandbox))).resolves.toStrictEqual([
        "checkout",
      ]);
    });

    it("implement runs in the given workingDirectory, never clones or branches, and gives the agent its git steps", async () => {
      const { claude, sandbox, spy, calls } = await world(
        implement.limits.timeLimitMinutes,
        [init("s-implement"), result(IMPLEMENTED)],
      );

      const spawned = await implement.start(spy, {
        ticket: "42",
        workingDirectory: "checkout",
        skillsContext: GITHUB,
      });
      const done = await spawned.wait();
      const prompt = await claude.read("agent-prompt.txt");

      expect(done.output.status).toBe("pr-opened");
      await expect(claude.read("agent-cwd.txt")).resolves.toBe(
        `${await realpath(workOf(sandbox, "checkout"))}\n`,
      );
      expect(cloned(calls)).toBe(false);
      expect(git(workOf(sandbox, "checkout"), "branch", "--show-current")).toBe(
        "main",
      );
      expect(prompt).toMatch(
        /`git switch --create sandcastle\/implement-42-[0-9a-f]{8}`/u,
      );
    });

    it("implement tells the agent to branch from base's tip on origin", async () => {
      const { claude, spy } = await world(implement.limits.timeLimitMinutes, [
        init("s-base"),
        result(IMPLEMENTED),
      ]);

      const spawned = await implement.start(spy, {
        ticket: "42",
        base: "feature",
        workingDirectory: "checkout",
        skillsContext: GITHUB,
      });
      await spawned.wait();
      const prompt = await claude.read("agent-prompt.txt");

      expect(prompt).toContain("`git fetch origin feature`");
      expect(prompt).toMatch(
        /`git switch --create sandcastle\/implement-42-[0-9a-f]{8} FETCH_HEAD`/u,
      );
      expect(prompt).toContain("`gh pr create --base feature`");
    });

    it("implement's round 2 tells the agent to switch to the existing branch", async () => {
      const { claude, sandbox, spy } = await world(
        implement.limits.timeLimitMinutes,
        [init("s-round2"), result(IMPLEMENTED)],
      );

      const spawned = await implement.start(spy, {
        ticket: "42",
        branch: "sandcastle/implement-42-round1",
        feedback: "Rename the constant.",
        workingDirectory: "checkout",
        skillsContext: GITHUB,
      });
      await spawned.wait();
      const prompt = await claude.read("agent-prompt.txt");

      expect(prompt).toContain("`git switch sandcastle/implement-42-round1`");
      expect(prompt).toContain("Rename the constant.");
      expect(git(workOf(sandbox, "checkout"), "branch", "--show-current")).toBe(
        "main",
      );
    });

    it("review gives the caller's base as the fixed point and its tickets as the spec, and never reads the pull request itself", async () => {
      const { claude, sandbox, spy, calls } = await world(
        review.limits.timeLimitMinutes,
        [init("s-review"), result(REVIEWED)],
      );

      const spawned = await review.start(spy, {
        pr: 7,
        base: "develop",
        tickets: ["12", "13"],
        workingDirectory: "checkout",
        skillsContext: GITHUB,
      });
      const done = await spawned.wait();
      const prompt = await claude.read("agent-prompt.txt");

      expect(done.output.verdict).toBe("approve");
      expect(prompt.startsWith("/code-review ")).toBe(true);
      expect(prompt).toContain("`gh pr checkout 7`");
      expect(prompt).toContain("The fixed point is `origin/develop`");
      expect(prompt).toContain("`12`, `13`");
      expect(prompt).not.toContain("no spec available");
      await expect(claude.read("agent-cwd.txt")).resolves.toBe(
        `${await realpath(workOf(sandbox, "checkout"))}\n`,
      );
      expect(cloned(calls)).toBe(false);
      expect(calls.map((call) => call.command).join("\n")).not.toMatch(
        /\bgh pr\b/u,
      );
    });

    it("review with no tickets says there is no spec", async () => {
      const { claude, spy } = await world(review.limits.timeLimitMinutes, [
        init("s-nospec"),
        result(REVIEWED),
      ]);

      const spawned = await review.start(spy, {
        pr: 7,
        base: "main",
        tickets: [],
        workingDirectory: "checkout",
        skillsContext: GITHUB,
      });
      await spawned.wait();

      await expect(claude.read("agent-prompt.txt")).resolves.toContain(
        'report "no spec available"',
      );
    });

    it("runs side-by-side tasks each in the caller's own directory, making none of its own", async () => {
      const { sandbox } = await world(implement.limits.timeLimitMinutes, []);
      await sandbox.exec({ command: `git clone --quiet ${origin} second` });
      const agent = fakeAgent({ lines: [init("s-side"), result(IMPLEMENTED)] });

      const spawned = await Promise.all([
        implement.start(sandbox, {
          name: "implement-1",
          ticket: "1",
          workingDirectory: "checkout",
          skillsContext: GITHUB,
          agent,
        }),
        implement.start(sandbox, {
          name: "implement-2",
          ticket: "2",
          workingDirectory: "second",
          skillsContext: GITHUB,
          agent,
        }),
      ]);
      const done = await Promise.all(spawned.map(async (one) => one.wait()));

      expect(done.map((one) => one.workingDirectory)).toStrictEqual([
        path.join(sandbox.workingDirectory, "checkout"),
        path.join(sandbox.workingDirectory, "second"),
      ]);
      await expect(readdir(workOf(sandbox))).resolves.toStrictEqual([
        "checkout",
        "second",
      ]);
    });

    it("rejects implement and review started without a workingDirectory, before running anything", async () => {
      const { spy, calls } = await world(implement.limits.timeLimitMinutes, []);
      const without: Record<string, unknown> = {
        ticket: "42",
        pr: 7,
        base: "main",
        tickets: [],
        repo: "acme/widgets",
        skillsContext: GITHUB,
      };

      await expect(
        // @ts-expect-error: an old-style input, with a repo and no workingDirectory.
        implement.start(spy, without),
      ).rejects.toThrow(/implement: workingDirectory is required/u);
      await expect(
        // @ts-expect-error: an old-style input, with a repo and no workingDirectory.
        review.start(spy, without),
      ).rejects.toThrow(/review: workingDirectory is required/u);
      expect(calls).toStrictEqual([]);
    });
  },
);
