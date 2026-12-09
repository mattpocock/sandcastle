import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BindMountSandboxHandle, ExecResult } from "@ai-hero/sandcastle";
import {
  AgentError,
  claudeCode,
  createBindMountSandboxProvider,
  run,
} from "@ai-hero/sandcastle";

// Issue #1864: with `claudeCode(model, { maxTurns })` or `{ maxBudgetUsd }`,
// Claude Code stops at the limit, prints a `result` line with `result: null`
// and exits 1. The iteration should end without the completion signal and the
// run go on to the next one (fresh session), not fail with an AgentError.

/** Claude Code 2.1.337's last line at `--max-turns 1` (verified live). */
const MAX_TURNS_RESULT = JSON.stringify({
  type: "result",
  subtype: "error_max_turns",
  is_error: true,
  num_turns: 2,
  result: null,
  errors: ["Reached maximum number of turns (1)"],
});

/** Claude Code's last line at `--max-budget-usd`. */
const MAX_BUDGET_RESULT = JSON.stringify({
  type: "result",
  subtype: "error_max_budget_usd",
  is_error: true,
  num_turns: 3,
  result: null,
  errors: ["Reached maximum budget ($0.01)"],
});

/** A failure that is not a limit: Claude Code exits 1 with this last line. */
const EXECUTION_ERROR_RESULT = JSON.stringify({
  type: "result",
  subtype: "error_during_execution",
  is_error: true,
  num_turns: 1,
  result: null,
  errors: ["Tool runner crashed"],
});

/** A clean final line from a session that finished without the signal. */
const CLEAN_RESULT = JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: false,
  num_turns: 1,
  result: "done for now",
});

const assistantText = (text: string): string =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "text", text }] },
  });

const sh = async (command: string, cwd: string): Promise<ExecResult> =>
  new Promise((resolve, reject) => {
    const proc = spawn("sh", ["-c", command], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });
  });

const git = async (args: string, cwd: string): Promise<string> => {
  const result = await sh(`git ${args}`, cwd);
  if (result.exitCode !== 0) {
    throw new Error(`git ${args} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
};

/** What one `claude` print command does: optionally commit, then stream `lines` and exit. */
interface ScriptedCall {
  readonly commit?: string;
  readonly lines: readonly string[];
  readonly exitCode: number;
}

/**
 * A bind-mount sandbox on the host whose `claude` plays `script`, one entry
 * per print command, and records how many it was asked for.
 */
const scriptedSandbox = (
  script: readonly ScriptedCall[],
  calls: { count: number },
) =>
  createBindMountSandboxProvider({
    name: "scripted-claude",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async (command, execOptions) => {
        const cwd = execOptions?.cwd ?? options.worktreePath;
        if (command.startsWith("claude ")) {
          const call = script[calls.count] ?? {
            lines: [CLEAN_RESULT],
            exitCode: 0,
          };
          calls.count += 1;
          if (call.commit !== undefined) {
            await sh(`echo ${calls.count} > ${call.commit}`, cwd);
            await git(`add ${call.commit}`, cwd);
            await git(`commit -q -m "work in ${call.commit}"`, cwd);
          }
          for (const line of call.lines) {
            execOptions?.onLine?.(line);
          }
          return {
            stdout: call.lines.join("\n"),
            stderr: "",
            exitCode: call.exitCode,
          };
        }
        return sh(command, cwd);
      },
      copyFileIn: async () => {},
      copyFileOut: async () => {},
      close: async () => {},
    }),
  });

describe("claudeCode with maxTurns or maxBudgetUsd, when a session reaches the limit (#1864)", () => {
  let hostDir = "";

  beforeEach(async () => {
    hostDir = await realpath(
      await mkdtemp(path.join(tmpdir(), "e2e-max-turns-")),
    );
    await git("init -q -b main", hostDir);
    await git('config user.email "test@test.com"', hostDir);
    await git('config user.name "Test"', hostDir);
    await sh("echo hello > hello.txt", hostDir);
    await git("add hello.txt", hostDir);
    await git('commit -q -m "initial commit"', hostDir);
  });

  afterEach(async () => {
    await rm(hostDir, { recursive: true, force: true });
  });

  const runScript = async (
    script: readonly ScriptedCall[],
    calls: { count: number },
    maxIterations: number,
  ) =>
    run({
      agent: claudeCode("haiku", {
        maxTurns: 1,
        maxBudgetUsd: 0.01,
        captureSessions: false,
      }),
      sandbox: scriptedSandbox(script, calls),
      cwd: hostDir,
      prompt: "do some work",
      branchStrategy: { type: "head" },
      maxIterations,
    });

  it("starts the next iteration when the turn limit stops a session", async () => {
    const calls = { count: 0 };
    const result = await runScript(
      [
        { lines: [assistantText("working"), MAX_TURNS_RESULT], exitCode: 1 },
        { lines: [CLEAN_RESULT], exitCode: 0 },
      ],
      calls,
      2,
    );

    expect(calls.count).toBe(2);
    expect(result.iterations.map((i) => i.stopReason)).toStrictEqual([
      "max-turns",
      "exited",
    ]);
    expect(result.completionSignal).toBeUndefined();
  });

  it("starts the next iteration when the budget limit stops a session", async () => {
    const calls = { count: 0 };
    const result = await runScript(
      [
        { lines: [MAX_BUDGET_RESULT], exitCode: 1 },
        { lines: [CLEAN_RESULT], exitCode: 0 },
      ],
      calls,
      2,
    );

    expect(calls.count).toBe(2);
    expect(result.iterations.map((i) => i.stopReason)).toStrictEqual([
      "max-budget",
      "exited",
    ]);
  });

  it("ends the run normally when the limit stops the last iteration", async () => {
    const calls = { count: 0 };
    const result = await runScript(
      [{ lines: [MAX_TURNS_RESULT], exitCode: 1 }],
      calls,
      1,
    );

    expect(calls.count).toBe(1);
    expect(result.iterations.map((i) => i.stopReason)).toStrictEqual([
      "max-turns",
    ]);
    expect(result.completionSignal).toBeUndefined();
  });

  it("keeps the commits made before the limit stopped the session", async () => {
    const calls = { count: 0 };
    const result = await runScript(
      [
        { commit: "first.txt", lines: [MAX_TURNS_RESULT], exitCode: 1 },
        { commit: "second.txt", lines: [CLEAN_RESULT], exitCode: 0 },
      ],
      calls,
      2,
    );

    expect(result.commits).toHaveLength(2);
    await expect(git("log --format=%s -2", hostDir)).resolves.toBe(
      "work in second.txt\nwork in first.txt",
    );
  });

  it("ends the run when the completion signal came before the limit", async () => {
    const calls = { count: 0 };
    const result = await runScript(
      [
        {
          lines: [
            assistantText("All done. <promise>COMPLETE</promise>"),
            MAX_TURNS_RESULT,
          ],
          exitCode: 1,
        },
      ],
      calls,
      3,
    );

    expect(calls.count).toBe(1);
    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    expect(result.iterations.map((i) => i.stopReason)).toStrictEqual([
      "completion-signal",
    ]);
  });

  it("reports completion-signal for a clean exit that output the signal", async () => {
    const calls = { count: 0 };
    const result = await runScript(
      [
        {
          lines: [
            assistantText("<promise>COMPLETE</promise>"),
            JSON.stringify({
              type: "result",
              subtype: "success",
              is_error: false,
              result: "<promise>COMPLETE</promise>",
            }),
          ],
          exitCode: 0,
        },
      ],
      calls,
      2,
    );

    expect(result.iterations.map((i) => i.stopReason)).toStrictEqual([
      "completion-signal",
    ]);
  });

  it("still fails the run on a non-zero exit with no limit stop, naming Claude Code's errors", async () => {
    const calls = { count: 0 };
    const error = await runScript(
      [{ lines: [EXECUTION_ERROR_RESULT], exitCode: 1 }],
      calls,
      2,
    ).catch((error_: unknown) => error_);

    expect(calls.count).toBe(1);
    expect(error).toBeInstanceOf(AgentError);
    expect(error).toHaveProperty(
      "message",
      "claude-code exited with code 1:\nTool runner crashed",
    );
  });

  it("does not fail a session that prints an interrupted turn's error, then exits 0", async () => {
    const calls = { count: 0 };
    const result = await runScript(
      [{ lines: [EXECUTION_ERROR_RESULT, CLEAN_RESULT], exitCode: 0 }],
      calls,
      1,
    );

    expect(result.iterations.map((i) => i.stopReason)).toStrictEqual([
      "exited",
    ]);
  });

  it("still fails the run on a non-zero exit with no result line", async () => {
    const calls = { count: 0 };
    const error = await runScript(
      [{ lines: [assistantText("partial")], exitCode: 1 }],
      calls,
      2,
    ).catch((error_: unknown) => error_);

    expect(calls.count).toBe(1);
    expect(error).toBeInstanceOf(AgentError);
  });
});
