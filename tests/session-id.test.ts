import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  AgentProvider,
  BindMountSandboxHandle,
  SandboxProvider,
} from "@ai-hero/sandcastle";
import {
  claudeCode,
  codex,
  copilot,
  createBindMountSandboxProvider,
  cursor,
  opencode,
  pi,
  run,
  vibe,
} from "@ai-hero/sandcastle";

// Sandcastle names host files after the session id an agent reports, so an
// id that isn't a plain file name must never become part of a host path.

const UNUSABLE_IDS = [
  "../../outside",
  "..",
  ".",
  "a/b",
  String.raw`a\b`,
  "a*",
  "a\nb",
];

/** One stream line, in each agent's own format, reporting a session id. */
const reportsSession: Record<
  string,
  { readonly agent: AgentProvider; readonly line: (id: string) => string }
> = {
  claudeCode: {
    agent: claudeCode("claude-opus-5-5"),
    line: (id) =>
      JSON.stringify({ type: "system", subtype: "init", session_id: id }),
  },
  cursor: {
    agent: cursor("auto"),
    line: (id) =>
      JSON.stringify({ type: "system", subtype: "init", session_id: id }),
  },
  pi: {
    agent: pi("model"),
    line: (id) => JSON.stringify({ type: "session", id }),
  },
  codex: {
    agent: codex("model"),
    line: (id) => JSON.stringify({ type: "thread.started", thread_id: id }),
  },
  opencode: {
    agent: opencode("model"),
    line: (id) => JSON.stringify({ type: "step_start", sessionID: id }),
  },
  copilot: {
    agent: copilot("model"),
    line: (id) => JSON.stringify({ type: "result", sessionId: id }),
  },
  vibe: {
    agent: vibe("model"),
    line: (id) =>
      JSON.stringify({ type: "message", role: "user", sessionId: id }),
  },
};

describe.each(Object.entries(reportsSession))(
  "%s's session id",
  (_name, { agent, line }) => {
    it("is taken when it is a plain file name", () => {
      expect(agent.parseStreamLine(line("3f2a-b_9.c"))).toContainEqual({
        type: "session_id",
        sessionId: "3f2a-b_9.c",
      });
    });

    it.each(UNUSABLE_IDS)("is not taken when it is %j", (id) => {
      const events = agent.parseStreamLine(line(id));
      expect(events.filter((e) => e.type === "session_id")).toStrictEqual([]);
    });
  },
);

const git = (cwd: string, ...args: string[]): void => {
  execFileSync("git", args, { cwd, stdio: "ignore" });
};

/** A sandbox sharing the host filesystem whose agent reports `sessionId`. */
const reportingSandbox = (sessionId: string): SandboxProvider =>
  createBindMountSandboxProvider({
    name: "host-fs",
    create: async ({ worktreePath }): Promise<BindMountSandboxHandle> => ({
      worktreePath,
      exec: async (_command, options) => {
        options?.onLine?.(
          JSON.stringify({
            type: "system",
            subtype: "init",
            session_id: sessionId,
          }),
        );
        options?.onLine?.(JSON.stringify({ type: "result", result: "done" }));
        return { stdout: "", stderr: "", exitCode: 0 };
      },
      copyFileIn: async (hostPath, sandboxPath) => {
        await copyFile(hostPath, sandboxPath);
      },
      copyFileOut: async (sandboxPath, hostPath) => {
        await copyFile(sandboxPath, hostPath);
      },
      close: async () => undefined,
    }),
  });

describe("a run whose agent reports a session id that isn't a file name", () => {
  let root = "";

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), "sandcastle-id-")));
    git(root, "init", "-b", "main");
    git(root, "config", "user.email", "test@test.com");
    git(root, "config", "user.name", "Test");
    git(root, "commit", "--allow-empty", "-m", "init");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("fails its session capture and writes nothing outside the session dir", async () => {
    const hostProjectsDir = path.join(root, "host", "projects");
    const sandboxProjectsDir = path.join(root, "sandbox", "projects");
    // Where the id would lead on each side, one level above the stores.
    const hostTarget = path.join(root, "host", "outside.jsonl");
    const sandboxSource = path.join(root, "sandbox", "outside.jsonl");
    await mkdir(path.dirname(sandboxSource), { recursive: true });
    writeFileSync(sandboxSource, "{}\n");

    const outcome = await run({
      agent: claudeCode("claude-opus-5-5", {
        sessionStorage: { hostProjectsDir, sandboxProjectsDir },
      }),
      sandbox: reportingSandbox("../../outside"),
      cwd: root,
      prompt: "Do the thing.",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: path.join(root, "run.log") },
    }).then(() => "the run succeeded", String);

    expect(existsSync(hostTarget)).toBe(false);
    expect(outcome).toMatch(
      /Session capture failed: .*isn't a plain file name/u,
    );
  });
});
