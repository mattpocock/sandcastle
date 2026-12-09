import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BindMountSandboxHandle } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  createSandbox,
  createWorktree,
  interactive,
  run,
} from "@ai-hero/sandcastle";

// When git can't say whether a worktree has uncommitted changes, cleanup
// keeps the worktree (and the work in it) instead of treating it as clean,
// warns with git's error, and returns its path as preservedWorktreePath.

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** Leaves an untracked file in the worktree, then makes `git status` fail there. */
const leaveWorkGitCannotCheck = (worktreePath: string): string => {
  const work = path.join(worktreePath, "work.txt");
  writeFileSync(work, "unreviewed work\n");
  const index = path.resolve(
    worktreePath,
    git(worktreePath, "rev-parse", "--git-path", "index"),
  );
  writeFileSync(index, "not an index\n");
  return work;
};

/** A bind-mount sandbox whose commands all succeed without running. */
const idleSandbox = () =>
  createBindMountSandboxProvider({
    name: "idle",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
      copyFileIn: async () => undefined,
      copyFileOut: async () => undefined,
      close: async () => undefined,
    }),
  });

/**
 * A bind-mount sandbox where the agent leaves uncommitted work that git then
 * can't check, and prints a finished Claude Code session.
 */
const agentLeavesWorkSandbox = (onWork: (work: string) => void) =>
  createBindMountSandboxProvider({
    name: "leaves-work",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async (command, execOptions) => {
        if (!command.includes("claude")) {
          return { stdout: "", stderr: "", exitCode: 0 };
        }
        onWork(leaveWorkGitCannotCheck(options.worktreePath));
        const lines = [
          JSON.stringify({ type: "system", subtype: "init", session_id: "s" }),
          JSON.stringify({
            type: "result",
            subtype: "success",
            result: "<promise>COMPLETE</promise>",
          }),
        ];
        for (const line of lines) {
          execOptions?.onLine?.(line);
        }
        return { stdout: lines.join("\n"), stderr: "", exitCode: 0 };
      },
      copyFileIn: async () => undefined,
      copyFileOut: async () => undefined,
      close: async () => undefined,
    }),
  });

/** A bind-mount sandbox where the interactive session leaves work git can't check. */
const sessionLeavesWorkSandbox = (onWork: (work: string) => void) =>
  createBindMountSandboxProvider({
    name: "session-leaves-work",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
      interactiveExec: async () => {
        onWork(leaveWorkGitCannotCheck(options.worktreePath));
        return { exitCode: 0 };
      },
      copyFileIn: async () => undefined,
      copyFileOut: async () => undefined,
      close: async () => undefined,
    }),
  });

const warnings = (spy: { readonly mock: { readonly calls: unknown[][] } }) =>
  spy.mock.calls.map((args) => args.map(String).join(" ")).join("\n");

describe("cleanup when the worktree status check fails", () => {
  let repo = "";

  beforeEach(() => {
    repo = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-status-check-")),
    );
    git(repo, "init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "init");
  }, 30_000);

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(repo, { recursive: true, force: true });
  });

  it.each([
    { type: "branch", branch: "work" } as const,
    { type: "merge-to-head" } as const,
  ])(
    "Worktree.close() keeps the worktree and warns ($type)",
    async (branchStrategy) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const wt = await createWorktree({ branchStrategy, cwd: repo });
      const work = leaveWorkGitCannotCheck(wt.worktreePath);

      const result = await wt.close();

      expect(result.preservedWorktreePath).toBe(wt.worktreePath);
      expect(existsSync(work)).toBe(true);
      expect(warnings(warn)).toContain(
        `Could not check worktree for uncommitted changes`,
      );
      expect(warnings(warn)).toContain(`preserved at ${wt.worktreePath}`);
    },
    30_000,
  );

  it("Sandbox.close() keeps the worktree and warns", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sandbox = await createSandbox({
      branch: "work",
      sandbox: idleSandbox(),
      cwd: repo,
    });
    const work = leaveWorkGitCannotCheck(sandbox.worktreePath);

    const result = await sandbox.close();

    expect(result.preservedWorktreePath).toBe(sandbox.worktreePath);
    expect(existsSync(work)).toBe(true);
    expect(warnings(warn)).toContain(
      `Could not check worktree for uncommitted changes`,
    );
  }, 30_000);

  it.each([
    { type: "branch", branch: "work" } as const,
    { type: "merge-to-head" } as const,
  ])(
    "run() keeps the worktree and its branch, and warns ($type)",
    async (branchStrategy) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      let work = "";
      const branchesBefore = git(repo, "branch", "--list");

      const result = await run({
        agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
        sandbox: agentLeavesWorkSandbox((w) => {
          work = w;
        }),
        cwd: repo,
        prompt: "Do the work.",
        branchStrategy,
        logging: { type: "stdout" },
      });

      expect(work).not.toBe("");
      expect(existsSync(work)).toBe(true);
      expect(result.preservedWorktreePath).toBe(path.dirname(work));
      expect(git(repo, "branch", "--list")).not.toBe(branchesBefore);
      expect(warnings(warn)).toContain(
        `Could not check worktree for uncommitted changes`,
      );
    },
    30_000,
  );

  it("interactive() keeps the worktree and warns", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    let work = "";

    const result = await interactive({
      agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
      sandbox: sessionLeavesWorkSandbox((w) => {
        work = w;
      }),
      cwd: repo,
      prompt: "Do the work.",
      branchStrategy: { type: "branch", branch: "work" },
    });

    expect(work).not.toBe("");
    expect(existsSync(work)).toBe(true);
    expect(result.preservedWorktreePath).toBe(path.dirname(work));
    expect(warnings(warn)).toContain(
      `Could not check worktree for uncommitted changes`,
    );
  }, 30_000);
});
