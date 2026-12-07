import { execFileSync, execSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BindMountSandboxHandle } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  run,
} from "@ai-hero/sandcastle";

// A real Claude Code agent factory, run in a scripted sandbox: the sandbox's
// exec plays back the stream-json Claude Code would print, so the whole run()
// flow (prompt, stream parsing, completion signal, result) runs for real.

const streamJson = (...events: readonly unknown[]): string[] =>
  events.map((event) => JSON.stringify(event));

const scriptedSandbox = (lines: readonly string[]) =>
  createBindMountSandboxProvider({
    name: "scripted",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async (_command, execOptions) => {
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

describe("run() with a scripted Claude Code sandbox", () => {
  let repo = "";

  beforeEach(() => {
    // The long path: on Windows, tmpdir() can be an 8.3 short path, which the
    // host git guard won't match against the worktree's gitdir.
    repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), "e2e-run-")));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it("returns the agent's session, output and completion signal", async () => {
    const sandbox = scriptedSandbox(
      streamJson(
        { type: "system", subtype: "init", session_id: "sess-e2e-1" },
        {
          type: "assistant",
          message: {
            content: [
              { type: "text", text: "All done. <promise>COMPLETE</promise>" },
            ],
          },
        },
        {
          type: "result",
          subtype: "success",
          result: "All done. <promise>COMPLETE</promise>",
        },
      ),
    );

    const result = await run({
      agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
      sandbox,
      cwd: repo,
      prompt: "Finish the task.",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: path.join(repo, "run.log") },
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    expect(result.iterations).toHaveLength(1);
    expect(result.iterations[0]?.sessionId).toBe("sess-e2e-1");
    expect(result.stdout).toContain("All done.");
    expect(result.commits).toStrictEqual([]);
  });

  /**
   * A sandbox whose agent commits, then locks its worktree and exits with
   * `exitCode`. `git worktree remove --force` refuses a locked worktree, so
   * the release after the run fails while `git status` (the dirty check)
   * still works. `locked.path` is the worktree it locked.
   */
  const lockingSandbox = (exitCode: number) => {
    const locked = { path: "" };
    const lines = streamJson(
      { type: "system", subtype: "init", session_id: "sess-locked" },
      {
        type: "result",
        subtype: "success",
        result: "Committed. <promise>COMPLETE</promise>",
      },
    );
    const sandbox = createBindMountSandboxProvider({
      name: "scripted",
      create: async (options): Promise<BindMountSandboxHandle> => ({
        worktreePath: options.worktreePath,
        exec: async (command, execOptions) => {
          if (!command.startsWith("claude ")) {
            return { stdout: "", stderr: "", exitCode: 0 };
          }
          const git = (...args: string[]): void => {
            execFileSync("git", args, {
              cwd: options.worktreePath,
              stdio: "ignore",
            });
          };
          writeFileSync(path.join(options.worktreePath, "agent.txt"), "x\n");
          git("add", "agent.txt");
          git(
            "-c",
            "user.name=agent",
            "-c",
            "user.email=agent@example.com",
            "commit",
            "-m",
            "agent work",
          );
          git("worktree", "lock", options.worktreePath);
          // The host path, in the platform's own form (backslashes on Windows).
          locked.path = path.resolve(options.worktreePath);
          for (const line of lines) {
            execOptions?.onLine?.(line);
          }
          return {
            stdout: lines.join("\n"),
            stderr: exitCode === 0 ? "" : "agent crashed",
            exitCode,
          };
        },
        copyFileIn: async () => undefined,
        copyFileOut: async () => undefined,
        close: async () => undefined,
      }),
    });
    return { sandbox, locked };
  };

  /**
   * A sandbox whose agent commits once in its worktree. With `moveHost`, the
   * host's checked-out branch also gains a commit while the agent runs, as if
   * someone committed on the host mid-run. `agentCommit.sha` is the agent's
   * commit; `hostCommit.sha` the host's, when there is one.
   */
  const committingSandbox = (moveHost: boolean) => {
    const agentCommit = { sha: "" };
    const hostCommit = { sha: "" };
    const lines = streamJson(
      { type: "system", subtype: "init", session_id: "sess-commit" },
      {
        type: "result",
        subtype: "success",
        result: "Committed. <promise>COMPLETE</promise>",
      },
    );
    const commitIn = (cwd: string, file: string): string => {
      const git = (...args: string[]): string =>
        execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
      writeFileSync(path.join(cwd, file), "x\n");
      git("add", file);
      git(
        "-c",
        "user.name=someone",
        "-c",
        "user.email=someone@example.com",
        "commit",
        "-m",
        `add ${file}`,
      );
      return git("rev-parse", "HEAD");
    };
    const sandbox = createBindMountSandboxProvider({
      name: "scripted",
      create: async (options): Promise<BindMountSandboxHandle> => ({
        worktreePath: options.worktreePath,
        exec: async (command, execOptions) => {
          // The worktree's own git commands (reading its branch, detaching it
          // before the merge) run for real; `git config --global` must not.
          if (command.startsWith("git ") && !command.startsWith("git config")) {
            const stdout = execSync(command, {
              cwd: execOptions?.cwd ?? options.worktreePath,
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
            });
            return { stdout, stderr: "", exitCode: 0 };
          }
          if (!command.startsWith("claude ")) {
            return { stdout: "", stderr: "", exitCode: 0 };
          }
          agentCommit.sha = commitIn(options.worktreePath, "agent.txt");
          if (moveHost) {
            hostCommit.sha = commitIn(repo, "host.txt");
          }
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
    return { sandbox, agentCommit, hostCommit };
  };

  it("reports only the agent's commits when the target branch moves during a merge-to-head run", async () => {
    const { sandbox, agentCommit, hostCommit } = committingSandbox(true);
    const result = await run({
      agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
      sandbox,
      cwd: repo,
      prompt: "Commit your work.",
      branchStrategy: { type: "merge-to-head" },
      logging: { type: "file", path: path.join(repo, "run.log") },
    });

    // The host's commit and the agent's both reached main, through a merge.
    const onMain = execFileSync("git", ["rev-list", "main"], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(onMain).toContain(hostCommit.sha);
    expect(onMain).toContain(agentCommit.sha);
    expect(result.branch).toBe("main");
    expect(result.commits).toStrictEqual([{ sha: agentCommit.sha }]);
  });

  it.each([
    { type: "head" },
    { type: "merge-to-head" },
    { type: "branch", branch: "agent/work" },
  ] as const)(
    "reports exactly the agent's commit with the $type branch strategy",
    async (branchStrategy) => {
      const { sandbox, agentCommit } = committingSandbox(false);
      const result = await run({
        agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
        sandbox,
        cwd: repo,
        prompt: "Commit your work.",
        branchStrategy,
        logging: { type: "file", path: path.join(repo, "run.log") },
      });

      expect(result.commits).toStrictEqual([{ sha: agentCommit.sha }]);
    },
  );

  it("returns a finished run's result when its worktree can't be removed afterwards", async () => {
    const { sandbox, locked } = lockingSandbox(0);
    const result = await run({
      agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
      sandbox,
      cwd: repo,
      prompt: "Commit your work.",
      branchStrategy: { type: "branch", branch: "agent/locked" },
      logging: { type: "file", path: path.join(repo, "run.log") },
    });

    expect(result.iterations[0]?.sessionId).toBe("sess-locked");
    expect(result.stdout).toContain("Committed.");
    expect(result.commits).toHaveLength(1);
    expect(result.branch).toBe("agent/locked");
    expect(result.preservedWorktreePath).toBe(locked.path);
  });

  it("rejects a failed run with the agent's error when its worktree can't be removed afterwards", async () => {
    const { sandbox, locked } = lockingSandbox(1);
    const promise = run({
      agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
      sandbox,
      cwd: repo,
      prompt: "Commit your work.",
      branchStrategy: { type: "branch", branch: "agent/locked" },
      logging: { type: "file", path: path.join(repo, "run.log") },
    });

    const rejection: unknown = await promise.catch((error: unknown) => error);
    expect(rejection).toMatchObject({
      _tag: "AgentError",
      preservedWorktreePath: locked.path,
    });
  });
});
