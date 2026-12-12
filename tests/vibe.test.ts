import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type {
  AgentProvider,
  BindMountSandboxHandle,
  ExecResult,
} from "@ai-hero/sandcastle";
import { createBindMountSandboxProvider, run, vibe } from "@ai-hero/sandcastle";
import { FAKE_VIBE, VIBE_STREAM_FIXTURE } from "./helpers/fakeVibe.js";

// vibe(): Mistral Vibe's headless mode, `vibe -p --output streaming`. Vibe
// prints one completed history entry per line, with no text deltas, and
// reports a failed run by its exit code and stderr alone.

const UUID =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u;

/** The session id in the recorded stream. */
const RECORDED_SESSION = "0b6f4c52-6d0e-4a8e-9a43-3f1f2b7c9d10";

const isWindows = process.platform === "win32";

const Argv = z.array(z.string());

/** The arguments a print command passes, read back the way a POSIX shell splits it. */
const argvOf = (command: string): string[] =>
  Argv.parse(
    JSON.parse(
      execFileSync(
        "sh",
        [
          "-c",
          `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- ${command}`,
        ],
        { encoding: "utf8" },
      ),
    ),
  );

/** The value after `flag` in `argv`, failing the test when the flag is absent. */
const flagValue = (argv: readonly string[], flag: string): string => {
  const value = argv[argv.indexOf(flag) + 1];
  assert(argv.includes(flag) && value !== undefined, `${flag} missing`);
  return value;
};

const fresh = (prompt = "Fix the bug.") => ({
  prompt,
  dangerouslySkipPermissions: true,
});

const resume = (sessionId: string, forkSession?: boolean) => ({
  prompt: "Carry on.",
  dangerouslySkipPermissions: true,
  resumeSession: sessionId,
  forkSession,
});

describe.skipIf(isWindows)("vibe(): the print command", () => {
  it("runs `vibe -p` headless, streaming, trusted, auto-approved, on the model", () => {
    const { command } = vibe("mistral-large-4-0").buildPrintCommand(fresh());
    const argv = argvOf(command);
    expect(command.startsWith("vibe ")).toBe(true);
    expect(argv.slice(0, 5)).toStrictEqual([
      "vibe",
      "-p",
      "--output",
      "streaming",
      "--trust",
    ]);
    expect(flagValue(argv, "--model")).toBe("mistral-large-4-0");
    expect(argv).toContain("--auto-approve");
  });

  it("gives the prompt on stdin, never in the command", () => {
    const prompt = "Fix 'the' bug; $(rm -rf /) && `id`";
    const printed = vibe("m").buildPrintCommand(fresh(prompt));
    expect(printed.stdin).toBe(prompt);
    expect(printed.command).not.toContain("Fix");
  });

  it("starts each new session under a fresh UUID it mints", () => {
    const agent = vibe("m");
    const first = flagValue(
      argvOf(agent.buildPrintCommand(fresh()).command),
      "--session-id",
    );
    const second = flagValue(
      argvOf(agent.buildPrintCommand(fresh()).command),
      "--session-id",
    );
    expect(first).toMatch(UUID);
    expect(second).toMatch(UUID);
    expect(first).not.toBe(second);
  });

  it("leaves out --auto-approve when permissions aren't skipped", () => {
    const { command } = vibe("m").buildPrintCommand({
      prompt: "p",
      dangerouslySkipPermissions: false,
    });
    expect(argvOf(command)).not.toContain("--auto-approve");
  });

  it("passes thinking as --thinking", () => {
    const { command } = vibe("m", { thinking: "high" }).buildPrintCommand(
      fresh(),
    );
    expect(flagValue(argvOf(command), "--thinking")).toBe("high");
  });

  it("resumes with --resume <id>, without the flags Vibe takes only for a new session", () => {
    const { command, stdin } = vibe("m", { thinking: "low" }).buildPrintCommand(
      resume(RECORDED_SESSION),
    );
    const argv = argvOf(command);
    expect(flagValue(argv, "--resume")).toBe(RECORDED_SESSION);
    expect(argv).toContain("--auto-approve");
    expect(argv).toContain("--trust");
    expect(argv).not.toContain("--model");
    expect(argv).not.toContain("--thinking");
    expect(argv).not.toContain("--session-id");
    expect(stdin).toBe("Carry on.");
  });

  it("can't fork: the command throws ForkNotSupportedError, and its storage says so", () => {
    const agent = vibe("m");
    expect(agent.sessionStorage.canFork).toBe(false);
    const thrown: unknown = (() => {
      try {
        agent.buildPrintCommand(resume(RECORDED_SESSION, true));
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({
      _tag: "ForkNotSupportedError",
      agentProvider: "vibe",
    });
    expect(String(thrown)).toMatch(/vibe cannot fork/u);
  });

  it("puts extraArgs after its own flags, on a new session and a resume", () => {
    const agent = vibe("m", { extraArgs: ["--max-price", "0.5"] });
    expect(
      argvOf(agent.buildPrintCommand(fresh()).command).slice(-2),
    ).toStrictEqual(["--max-price", "0.5"]);
    expect(
      argvOf(agent.buildPrintCommand(resume(RECORDED_SESSION)).command).slice(
        -2,
      ),
    ).toStrictEqual(["--max-price", "0.5"]);
  });
});

describe("vibe(): the provider", () => {
  it("is named vibe, with its env, and captures sessions by default", () => {
    const agent = vibe("m", { env: { MISTRAL_API_KEY: "k" } });
    expect(agent.name).toBe("vibe");
    expect(agent.env).toStrictEqual({ MISTRAL_API_KEY: "k" });
    expect(agent.captureSessions).toBe(true);
    expect(vibe("m", { captureSessions: false }).captureSessions).toBe(false);
  });

  it("starts the interactive TUI on the model, seeded with the prompt", () => {
    const agent: AgentProvider = vibe("mistral-large-4-0", {
      thinking: "max",
    });
    expect(
      agent.buildInteractiveArgs?.({
        prompt: "Plan it.",
        dangerouslySkipPermissions: true,
      }),
    ).toStrictEqual([
      "vibe",
      "--model",
      "mistral-large-4-0",
      "--thinking",
      "max",
      "--auto-approve",
      "--trust",
      "Plan it.",
    ]);
    expect(
      agent.buildInteractiveArgs?.({
        prompt: "",
        dangerouslySkipPermissions: false,
      }),
    ).toStrictEqual([
      "vibe",
      "--model",
      "mistral-large-4-0",
      "--thinking",
      "max",
      "--trust",
    ]);
  });
});

describe("vibe(): the stream", () => {
  const parse = (line: string) => vibe("m").parseStreamLine(line);
  const recorded = readFileSync(VIBE_STREAM_FIXTURE, "utf8")
    .split("\n")
    .filter((line) => line !== "");

  it("reads a recorded run: the session id, each reply, the shell call", () => {
    expect(recorded.flatMap((line) => parse(line))).toStrictEqual([
      { type: "session_id", sessionId: RECORDED_SESSION },
      { type: "text", text: "I'll write the file." },
      { type: "result", result: "I'll write the file." },
      { type: "tool_call", name: "Bash", args: "echo hi > hello.txt" },
      { type: "text", text: "Wrote hello.txt. <promise>COMPLETE</promise>" },
      {
        type: "result",
        result: "Wrote hello.txt. <promise>COMPLETE</promise>",
      },
    ]);
  });

  /** A completed entry as Vibe streams it, with `fields` laid over it. */
  const entry = (fields: Record<string, unknown>): string =>
    JSON.stringify({
      id: "entry-1",
      sessionId: RECORDED_SESSION,
      turnId: "turn-1",
      generationStatus: "completed",
      ...fields,
    });

  /** A completed tool call of `kind`, with `input`. */
  const effect = (kind: string, input: unknown): string =>
    entry({
      type: "effect",
      title: kind,
      detail: { toolName: `x.${kind}`, kind, input },
      state: { status: "completed" },
    });

  it.each([
    {
      kind: "shell",
      input: { command: "npm test" },
      name: "Bash",
      args: "npm test",
    },
    {
      kind: "web_search",
      input: { query: "vitest retry" },
      name: "WebSearch",
      args: "vitest retry",
    },
    {
      kind: "web_fetch",
      input: { url: "https://example.com" },
      name: "WebFetch",
      args: "https://example.com",
    },
    {
      kind: "subagent",
      input: { task: "Review the diff", agent: "explore" },
      name: "Agent",
      args: "Review the diff",
    },
    { kind: "skill", input: { name: "tdd" }, name: "Skill", args: "tdd" },
  ])("shows a $kind call as $name", ({ kind, input, name, args }) => {
    expect(parse(effect(kind, input))).toStrictEqual([
      { type: "tool_call", name, args },
    ]);
  });

  it("shows no other tool calls, and none without the display field", () => {
    expect(parse(effect("file_edit", { file_path: "a.ts" }))).toStrictEqual([]);
    expect(parse(effect("constructor", { name: "x" }))).toStrictEqual([]);
    expect(parse(effect("shell", { cmd: "ls" }))).toStrictEqual([]);
    expect(parse(effect("shell", null))).toStrictEqual([]);
  });

  it("joins a reply's text blocks the way Vibe does, and skips its other blocks", () => {
    const line = entry({
      type: "message",
      role: "assistant",
      content: [
        { type: "text", text: "One." },
        { type: "image", attachment: {} },
        { type: "text", text: "Two." },
      ],
      outcome: { type: "committed" },
    });
    expect(parse(line)).toStrictEqual([
      { type: "text", text: "One.\n\nTwo." },
      { type: "result", result: "One.\n\nTwo." },
    ]);
  });

  it("skips a reply Vibe discarded, and a reply with no text", () => {
    const discarded = entry({
      type: "message",
      role: "assistant",
      content: [{ type: "text", text: "Draft cut off at the limit" }],
      outcome: { type: "discarded", cause: "output_limit" },
    });
    const empty = entry({
      type: "message",
      role: "assistant",
      content: [{ type: "text", text: "  " }],
    });
    expect(parse(discarded)).toStrictEqual([]);
    expect(parse(empty)).toStrictEqual([]);
  });

  it("skips reasoning, notices and lines that aren't entries", () => {
    expect(parse(entry({ type: "reasoning", text: "Hmm." }))).toStrictEqual([]);
    expect(parse(entry({ type: "notice", detail: {} }))).toStrictEqual([]);
    expect(parse("Reading API keys from the system keyring")).toStrictEqual([]);
    expect(parse("{not json")).toStrictEqual([]);
    expect(parse("[]")).toStrictEqual([]);
    expect(parse("null")).toStrictEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Through run(): a bind-mount sandbox on this machine, its own HOME standing
// in for the agent's home dir, and the fake `vibe` on its PATH.
// ---------------------------------------------------------------------------

const Recorded = z.object({
  argv: z.array(z.string()),
  stdin: z.string(),
  cwd: z.string(),
});

const sh = async (
  command: string,
  options: {
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    readonly stdin?: string;
    readonly onLine?: (line: string) => void;
  },
): Promise<ExecResult> =>
  new Promise((resolve, reject) => {
    const proc = spawn("sh", ["-c", command], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let partial = "";
    proc.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      const lines = (partial + chunk).split("\n");
      partial = lines.pop() ?? "";
      for (const line of lines) options.onLine?.(line);
    });
    proc.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (partial !== "") options.onLine?.(partial);
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });
    // The command may exit without reading stdin; only that EPIPE is harmless.
    proc.stdin.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") throw error;
    });
    proc.stdin.end(options.stdin ?? "");
  });

describe.skipIf(isWindows)("vibe() through run()", () => {
  let root = "";
  let repo = "";
  let fakeBin = "";
  let hostSessions = "";
  let record = "";
  /** The home dir of each sandbox created, in order. */
  let homes: string[] = [];
  let failWith: { readonly exit: number; readonly stderr: string } | undefined;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "vibe-run-"));
    repo = path.join(root, "repo");
    fakeBin = path.join(root, "bin");
    hostSessions = path.join(root, "host-sessions");
    record = path.join(root, "record.jsonl");
    homes = [];
    failWith = undefined;
    execFileSync("mkdir", ["-p", repo, fakeBin]);
    writeFileSync(path.join(fakeBin, "vibe"), FAKE_VIBE);
    chmodSync(path.join(fakeBin, "vibe"), 0o755);
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    git("config", "user.email", "test@test.com");
    git("config", "user.name", "Test");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** A sandbox on this machine whose home and temp dir are fresh each time. */
  const localSandbox = () =>
    createBindMountSandboxProvider({
      name: "local",
      create: async (options): Promise<BindMountSandboxHandle> => {
        const home = mkdtempSync(path.join(root, "home-"));
        const tmp = mkdtempSync(path.join(root, "tmp-"));
        homes.push(home);
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          ...options.env,
          HOME: home,
          PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`,
          FAKE_VIBE_RECORD: record,
          FAKE_VIBE_STREAM: VIBE_STREAM_FIXTURE,
          ...(failWith === undefined
            ? {}
            : {
                FAKE_VIBE_EXIT: String(failWith.exit),
                FAKE_VIBE_STDERR: failWith.stderr,
              }),
        };
        return {
          worktreePath: options.worktreePath,
          sandboxHomedir: home,
          sandboxTmpdir: tmp,
          exec: async (command, execOptions) =>
            sh(command, {
              cwd: execOptions?.cwd ?? options.worktreePath,
              env,
              stdin: execOptions?.stdin,
              onLine: execOptions?.onLine,
            }),
          copyFileIn: async (hostPath, sandboxPath) => {
            await mkdir(path.dirname(sandboxPath), { recursive: true });
            await copyFile(hostPath, sandboxPath);
          },
          copyFileOut: async (sandboxPath, hostPath) => {
            await mkdir(path.dirname(hostPath), { recursive: true });
            await copyFile(sandboxPath, hostPath);
          },
          close: async () => undefined,
        };
      },
    });

  const calls = () =>
    readFileSync(record, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => Recorded.parse(JSON.parse(line)));

  const agent = () =>
    vibe("mistral-large-4-0", {
      sessionStorage: { hostSessionsDir: hostSessions },
    });

  const runOnce = async (prompt: string) =>
    run({
      agent: agent(),
      sandbox: localSandbox(),
      cwd: repo,
      prompt,
      branchStrategy: { type: "head" },
      logging: { type: "file", path: path.join(root, "run.log") },
    });

  it("runs Vibe on the prompt, reads its stream, and keeps its session on the host", async () => {
    const result = await runOnce("Write hello.txt.");

    const [call] = calls();
    assert(call !== undefined);
    expect(call.stdin).toBe("Write hello.txt.");
    const sessionId = flagValue(call.argv, "--session-id");
    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    expect(result.iterations[0]?.sessionId).toBe(sessionId);
    expect(result.iterations[0]?.stopReason).toBe("completion-signal");
    const captured = path.join(hostSessions, `${sessionId}.tar`);
    expect(result.iterations[0]?.sessionFilePath).toBe(captured);
    expect(existsSync(captured)).toBe(true);
    // Vibe reports no per-call token counts, so there is no figure to show.
    expect(result.iterations[0]?.usage).toBeUndefined();
    expect(result.iterations[0]?.contextWindow).toBeUndefined();
  });

  it("resumes the session in a new sandbox: the session and its plugin store go back in", async () => {
    const first = await runOnce("Write hello.txt.");
    assert(first.resume !== undefined, "run() offers no resume");

    const second = await first.resume("Now add a test.");

    const [, call] = calls();
    assert(call !== undefined);
    const sessionId = first.iterations[0]?.sessionId;
    expect(flagValue(call.argv, "--resume")).toBe(sessionId);
    expect(call.argv).not.toContain("--model");
    expect(call.stdin).toBe("Now add a test.");
    expect(second.iterations[0]?.sessionId).toBe(sessionId);
    const [, resumedHome] = homes;
    assert(resumedHome !== undefined);
    assert(sessionId !== undefined);
    const store = path.join(resumedHome, ".vibe", "logs", "session");
    expect(
      readFileSync(
        path.join(
          store,
          "unified",
          sessionId,
          "journal",
          "0000000000000001.jsonl",
        ),
        "utf8",
      )
        .trim()
        .split("\n"),
    ).toHaveLength(2);
    expect(
      readFileSync(
        path.join(store, "plugins", "blobs", "ab", "abcdef"),
        "utf8",
      ),
    ).toBe("plugin\n");
  });

  it("refuses to fork before any sandbox starts", async () => {
    const first = await runOnce("Write hello.txt.");
    await expect(first.fork?.("Try another way.")).rejects.toThrow(
      /vibe cannot fork/u,
    );
    expect(homes).toHaveLength(1);
  });

  it.each([
    [1, "Error: Unknown model: nope. Available: mistral-large-4-0"],
    [2, "Error: The model API failed after retries"],
    [3, "Stopped: turn_limit"],
  ])(
    "fails the run on exit code %i, with Vibe's stderr",
    async (exit, stderr) => {
      failWith = { exit, stderr };
      await expect(runOnce("Write hello.txt.")).rejects.toThrow(
        `vibe exited with code ${String(exit)}:\n${stderr}`,
      );
    },
  );
});
