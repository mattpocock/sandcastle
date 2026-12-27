import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BindMountSandboxHandle } from "@ai-hero/sandcastle";
import { createBindMountSandboxProvider, pi, run } from "@ai-hero/sandcastle";

// `logging: { type: "file", timestamps: true }` starts every line of the run
// log with a UTC ISO-8601 stamp, once per line, however many chunks it took.

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /u;

const textDelta = (delta: string): string =>
  JSON.stringify({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta },
  });

const toolStart = (toolName: string): string =>
  JSON.stringify({
    type: "tool_execution_start",
    toolName,
    args: { command: "ls" },
  });

describe("run() with timestamped file logging", () => {
  let repo = "";

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-log-stamps-"));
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

  /** Runs a Pi that streams `lines` of output; returns the run log's lines. */
  const runLog = async (
    lines: readonly string[],
    options: { readonly timestamps?: boolean; readonly verbose?: boolean },
  ): Promise<string[]> => {
    const logPath = path.join(repo, "run.log");
    const sandbox = createBindMountSandboxProvider({
      name: "scripted-pi",
      create: async (createOptions): Promise<BindMountSandboxHandle> => ({
        worktreePath: createOptions.worktreePath,
        exec: async (_command, execOptions) => {
          for (const line of lines) {
            execOptions?.onLine?.(line);
          }
          return { stdout: "", stderr: "", exitCode: 0 };
        },
        copyFileIn: async () => undefined,
        copyFileOut: async () => undefined,
        close: async () => undefined,
      }),
    });
    await run({
      agent: pi("test-model", { captureSessions: false }),
      sandbox,
      cwd: repo,
      prompt: "Go.",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: logPath, ...options },
    });
    return readFileSync(logPath, "utf8").split("\n");
  };

  // "First sentence. " and "Second sentence.\n" reach the log as two text
  // chunks (a chunk ends at a sentence boundary) making up one line.
  const chunkedLine = [
    textDelta("First sentence. "),
    textDelta("Second sentence.\n"),
    toolStart("bash"),
    textDelta("Done.\n"),
  ];

  it("starts every line with a UTC ISO-8601 timestamp", async () => {
    const lines = await runLog(chunkedLine, { timestamps: true });
    const written = lines.filter((line) => line.length > 0);
    expect(written.length).toBeGreaterThan(3);
    for (const line of written) {
      expect(line).toMatch(STAMP);
    }
  });

  it("stamps a line streamed in several chunks once", async () => {
    const lines = await runLog(chunkedLine, { timestamps: true });
    const prose = lines.filter((line) => line.includes("First sentence."));
    expect(prose).toHaveLength(1);
    const [line = ""] = prose;
    expect(line).toMatch(STAMP);
    expect(line.replace(STAMP, "")).toBe("First sentence. Second sentence.");
  });

  it("stamps the agent's raw lines in verbose mode too", async () => {
    const lines = await runLog(chunkedLine, {
      timestamps: true,
      verbose: true,
    });
    const written = lines.filter((line) => line.length > 0);
    expect(written.some((line) => line.includes('"text_delta"'))).toBe(true);
    for (const line of written) {
      expect(line).toMatch(STAMP);
    }
  });

  it("writes no timestamps by default", async () => {
    const lines = await runLog(chunkedLine, {});
    // Untimestamped writes are async and may land out of order, so this
    // checks only that the prose is there.
    expect(lines.some((line) => line.includes("Second sentence."))).toBe(true);
    expect(lines.filter((line) => STAMP.test(line))).toStrictEqual([]);
  });
});
