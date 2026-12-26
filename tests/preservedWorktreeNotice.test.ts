import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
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
  run,
} from "@ai-hero/sandcastle";

// A run that leaves uncommitted work keeps its worktree and says so. With
// file logging, that notice goes to the log file, the one place an
// unattended caller reads (#931).

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/**
 * A bind-mount sandbox where the agent leaves an uncommitted file in the
 * worktree, then prints a finished Claude Code session.
 */
const agentLeavesWorkSandbox = () =>
  createBindMountSandboxProvider({
    name: "leaves-work",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async (command, execOptions) => {
        if (!command.includes("claude")) {
          return { stdout: "", stderr: "", exitCode: 0 };
        }
        writeFileSync(
          path.join(options.worktreePath, "work.txt"),
          "unreviewed work\n",
        );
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

describe("the preserved-worktree notice", () => {
  let repo = "";

  beforeEach(() => {
    repo = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-preserved-notice-")),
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
    "reaches the log file when run() logs to a file ($type)",
    async (branchStrategy) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const logPath = path.join(repo, "run.log");

      const result = await run({
        agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
        sandbox: agentLeavesWorkSandbox(),
        cwd: repo,
        prompt: "Do the work.",
        branchStrategy,
        logging: { type: "file", path: logPath },
      });

      const worktreePath = result.preservedWorktreePath;
      expect(worktreePath).toBeDefined();
      const log = readFileSync(logPath, "utf8");
      expect(log).toContain(
        `Run succeeded but worktree has uncommitted changes at ${worktreePath}`,
      );
      expect(log).toContain(`To review: cd ${worktreePath}`);
      expect(log).toContain(
        `To clean up: git worktree remove --force ${worktreePath}`,
      );
    },
    30_000,
  );
});
