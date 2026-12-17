import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";
import type {
  BindMountSandboxHandle,
  ExecResult,
  SandboxProvider,
} from "@ai-hero/sandcastle";
import {
  AgentError,
  claudeCode,
  createBindMountSandboxProvider,
  run,
} from "@ai-hero/sandcastle";

// A run can fail after the agent has started a session: it hits a usage
// limit and exits non-zero, or it goes silent past the idle timeout. The
// session is still worth resuming, so Sandcastle captures it to the host and
// puts its id on the error, ready for `run({ resumeSession })`.

const SESSION_ID = "4b1d0c2e-limit-7f3a";

/** What the scripted Claude Code does on its next turn. */
type Turn = "usage-limit" | "idle" | "done";

const init = (id: string): string =>
  JSON.stringify({ type: "system", subtype: "init", session_id: id });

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

/** Plays one Claude Code turn, reporting session `SESSION_ID`. */
const playTurn = async (
  turn: Turn,
  onLine: ((line: string) => void) | undefined,
): Promise<ExecResult> => {
  onLine?.(init(SESSION_ID));
  if (turn === "idle") {
    // Silent well past the idle timeout; the run gives up first.
    await sleep(1500);
    return { stdout: "", stderr: "", exitCode: 0 };
  }
  if (turn === "usage-limit") {
    const line = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: true,
      result: "Claude AI usage limit reached",
    });
    onLine?.(line);
    return { stdout: line, stderr: "", exitCode: 1 };
  }
  const line = JSON.stringify({
    type: "result",
    subtype: "success",
    result: "Picked up where I left off.",
  });
  onLine?.(line);
  return { stdout: line, stderr: "", exitCode: 0 };
};

/** Everything the scripted sandbox saw, for the assertions. */
interface Recorder {
  readonly agentCommands: string[];
  /** The contents of the files copied into the sandbox. */
  readonly copiedIn: string[];
}

/**
 * A bind-mount sandbox on the host whose Claude Code plays `turns` in order.
 * Copying a session out writes a stand-in session file on the host, or fails
 * when `failCapture` is set.
 */
const scriptedSandbox = (
  turns: Turn[],
  recorder: Recorder,
  options: { readonly failCapture?: boolean } = {},
): SandboxProvider =>
  createBindMountSandboxProvider({
    name: "scripted-claude",
    create: async ({ worktreePath }): Promise<BindMountSandboxHandle> => ({
      worktreePath,
      exec: async (command, execOptions) => {
        if (command.startsWith("claude ")) {
          recorder.agentCommands.push(command);
          return playTurn(turns.shift() ?? "done", execOptions?.onLine);
        }
        return sh(command, execOptions?.cwd ?? worktreePath);
      },
      copyFileIn: async (hostPath) => {
        recorder.copiedIn.push(await readFile(hostPath, "utf8"));
      },
      copyFileOut: async (_sandboxPath, hostPath) => {
        if (options.failCapture === true) {
          throw new Error("the sandbox's session file is gone");
        }
        await mkdir(path.dirname(hostPath), { recursive: true });
        await writeFile(hostPath, `${init(SESSION_ID)}\n`);
      },
      close: async () => undefined,
    }),
  });

describe("a run that fails after its agent started a session", () => {
  let root = "";
  let repo = "";
  let recorder: Recorder = { agentCommands: [], copiedIn: [] };

  const agent = () =>
    claudeCode("claude-opus-5-5", {
      sessionStorage: {
        hostProjectsDir: path.join(root, "host-projects"),
        sandboxProjectsDir: path.join(root, "sandbox-projects"),
      },
    });

  const runWith = async (
    sandbox: SandboxProvider,
    extra: { resumeSession?: string; idleTimeoutSeconds?: number } = {},
  ) =>
    run({
      agent: agent(),
      sandbox,
      cwd: repo,
      prompt: "Build the plan.",
      maxIterations: 1,
      branchStrategy: { type: "head" },
      logging: { type: "file", path: path.join(root, "run.log") },
      ...extra,
    });

  /** The error `promise` rejects with. */
  const rejection = async (promise: Promise<unknown>): Promise<unknown> =>
    promise.then(
      () => assert.fail("the run should have failed"),
      (error: unknown) => error,
    );

  beforeEach(async () => {
    root = await realpath(
      await mkdtemp(path.join(tmpdir(), "e2e-failed-session-")),
    );
    repo = path.join(root, "repo");
    await mkdir(repo);
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    git("config", "user.email", "test@test.com");
    git("config", "user.name", "Test");
    git("commit", "--allow-empty", "-m", "init");
    recorder = { agentCommands: [], copiedIn: [] };
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("puts the captured session's id on the AgentError when the agent exits non-zero", async () => {
    const error = await rejection(
      runWith(scriptedSandbox(["usage-limit"], recorder)),
    );

    assert.instanceOf(error, AgentError);
    expect(error.message).toContain("usage limit");
    expect(error.sessionId).toBe(SESSION_ID);
    assert.isDefined(error.sessionFilePath);
    expect(error.sessionFilePath).toBe(
      agent().sessionStorage.hostSessionFilePath(repo, SESSION_ID),
    );
    expect(existsSync(error.sessionFilePath)).toBe(true);
  });

  it("lets the next run resume the failed run's session", async () => {
    const error = await rejection(
      runWith(scriptedSandbox(["usage-limit"], recorder)),
    );
    assert.instanceOf(error, AgentError);
    assert.isDefined(error.sessionFilePath);

    const result = await runWith(scriptedSandbox(["done"], recorder), {
      resumeSession: error.sessionId,
    });

    expect(result.iterations).toHaveLength(1);
    expect(recorder.agentCommands.at(-1)).toContain(`--resume '${SESSION_ID}'`);
    // The captured session went back into the sandbox for the agent.
    expect(recorder.copiedIn).toContainEqual(
      expect.stringContaining(SESSION_ID),
    );
    expect(result.iterations[0]?.sessionId).toBe(SESSION_ID);
  });

  it("puts the captured session's id on the error when the agent goes idle", async () => {
    const error = await rejection(
      runWith(scriptedSandbox(["idle"], recorder), {
        idleTimeoutSeconds: 0.2,
      }),
    );

    expect(error).toMatchObject({
      _tag: "AgentIdleTimeoutError",
      sessionId: SESSION_ID,
    });
    assert.instanceOf(error, Error);
    const sessionFilePath: unknown = Reflect.get(error, "sessionFilePath");
    assert(typeof sessionFilePath === "string");
    await expect(readFile(sessionFilePath, "utf8")).resolves.toContain(
      SESSION_ID,
    );

    const result = await runWith(scriptedSandbox(["done"], recorder), {
      resumeSession: SESSION_ID,
    });
    expect(recorder.agentCommands.at(-1)).toContain(`--resume '${SESSION_ID}'`);
    expect(result.iterations).toHaveLength(1);
  });

  it("keeps the agent's error, with no session id, when the capture fails", async () => {
    const error = await rejection(
      runWith(
        scriptedSandbox(["usage-limit"], recorder, { failCapture: true }),
      ),
    );

    assert.instanceOf(error, AgentError);
    expect(error.message).toContain("usage limit");
    expect(error.sessionId).toBeUndefined();
    expect(error.sessionFilePath).toBeUndefined();
  });
});
