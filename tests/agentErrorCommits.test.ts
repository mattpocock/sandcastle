import { spawn } from "node:child_process";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";
import type {
  BindMountSandboxHandle,
  ExecResult,
  IsolatedSandboxHandle,
} from "@ai-hero/sandcastle";
import {
  AgentError,
  createBindMountSandboxProvider,
  createIsolatedSandboxProvider,
  createSandbox,
  createWorktree,
  pi,
  run,
} from "@ai-hero/sandcastle";

// An agent can commit and then have its stream report an error: the provider
// drops a long streaming turn, pi emits `agent_end` with `stopReason: "error"`
// and exits 0. The run fails with an AgentError, and that error must carry the
// commits the agent made, so a caller can find the work on the branch.

/** pi's last line when the provider dropped the connection mid-turn. */
const DROPPED_STREAM = JSON.stringify({
  type: "agent_end",
  messages: [
    {
      role: "assistant",
      content: [],
      stopReason: "error",
      errorMessage: "Connection error.: other side closed",
    },
  ],
});

/** pi's last line when a turn finished cleanly. */
const CLEAN_STREAM = JSON.stringify({
  type: "agent_end",
  messages: [{ role: "assistant", content: [], stopReason: "stop" }],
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

/**
 * One pi turn per entry, in order: `commit` makes the agent commit a file
 * before its stream ends, `drop` ends the stream with a provider error.
 */
interface Turn {
  readonly commit: boolean;
  readonly drop: boolean;
}

/** Plays the next turn in `cwd`, standing in for `pi -p ...`. */
const playTurn = async (
  turns: Turn[],
  cwd: string,
  onLine: ((line: string) => void) | undefined,
): Promise<ExecResult> => {
  const turn = turns.shift() ?? { commit: false, drop: false };
  if (turn.commit) {
    const name = `work-${String(Date.now())}-${String(Math.random()).slice(2)}.txt`;
    await sh(
      `echo work > ${name} && git add ${name} && git commit -q -m "work before the drop"`,
      cwd,
    );
  }
  const line = turn.drop ? DROPPED_STREAM : CLEAN_STREAM;
  onLine?.(line);
  return { stdout: line, stderr: "", exitCode: 0 };
};

/** A bind-mount sandbox that runs on the host, with a scripted pi. */
const bindMountSandbox = (turns: Turn[]) =>
  createBindMountSandboxProvider({
    name: "dropped-pi-bind-mount",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async (command, execOptions) => {
        const cwd = execOptions?.cwd ?? options.worktreePath;
        if (command.startsWith("pi ")) {
          return playTurn(turns, cwd, execOptions?.onLine);
        }
        return sh(command, cwd);
      },
      copyFileIn: async () => {},
      copyFileOut: async () => {},
      close: async () => {},
    }),
  });

/** An isolated sandbox in a temp directory, with a scripted pi. */
const isolatedSandbox = (turns: Turn[]) =>
  createIsolatedSandboxProvider({
    name: "dropped-pi-isolated",
    create: async (): Promise<IsolatedSandboxHandle> => {
      const root = await mkdtemp(path.join(tmpdir(), "e2e-dropped-pi-"));
      const worktreePath = path.join(root, "workspace");
      await mkdir(worktreePath);
      return {
        worktreePath,
        exec: async (command, execOptions) => {
          const cwd = execOptions?.cwd ?? worktreePath;
          if (command.startsWith("pi ")) {
            return playTurn(turns, cwd, execOptions?.onLine);
          }
          return sh(command, cwd);
        },
        copyIn: async (hostPath, sandboxPath) => {
          const info = await stat(hostPath);
          if (info.isDirectory()) {
            await cp(hostPath, sandboxPath, { recursive: true });
          } else {
            await mkdir(path.dirname(sandboxPath), { recursive: true });
            await copyFile(hostPath, sandboxPath);
          }
        },
        copyFileOut: async (sandboxPath, hostPath) => {
          await mkdir(path.dirname(hostPath), { recursive: true });
          await copyFile(sandboxPath, hostPath);
        },
        close: async () => {
          await rm(root, { recursive: true, force: true });
        },
      };
    },
  });

const agent = pi("anthropic/claude-haiku-5-5", { captureSessions: false });

/** What a rejected call rejected with. */
const rejection = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => {
      throw new Error("expected the call to reject");
    },
    (error: unknown) => error,
  );

/** The SHAs of the commits on the error, failing the test when it isn't an AgentError. */
const commitShas = (error: unknown): string[] | undefined => {
  expect(error).toMatchObject({ _tag: "AgentError" });
  if (typeof error !== "object" || error === null || !("commits" in error)) {
    return undefined;
  }
  const { commits } = error;
  if (!Array.isArray(commits)) {
    return undefined;
  }
  return commits.map((commit: unknown) =>
    typeof commit === "object" &&
    commit !== null &&
    "sha" in commit &&
    typeof commit.sha === "string"
      ? commit.sha
      : "",
  );
};

/** Asserts each SHA names a real commit in `repo`, made by the agent. */
const expectAgentCommits = async (
  shas: string[] | undefined,
  count: number,
  repo: string,
) => {
  expect(shas).toHaveLength(count);
  const subjects = await Promise.all(
    (shas ?? []).map(async (sha) => {
      expect(sha).toMatch(/^[0-9a-f]{40}$/u);
      return git(`log -1 --format=%s ${sha}`, repo);
    }),
  );
  expect(subjects).toStrictEqual(
    Array.from({ length: count }, () => "work before the drop"),
  );
};

describe("an agent that commits, then its stream reports an error", () => {
  let hostDir = "";

  beforeEach(async () => {
    // The real path: on Windows, tmpdir() can be an 8.3 short path, which
    // Sandcastle's host git guard rejects as leading elsewhere.
    hostDir = await realpath(
      await mkdtemp(path.join(tmpdir(), "e2e-agent-error-commits-")),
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

  it("run() with the head strategy rejects with the commit", async () => {
    const error = await rejection(
      run({
        agent,
        sandbox: bindMountSandbox([{ commit: true, drop: true }]),
        cwd: hostDir,
        prompt: "do some work",
        branchStrategy: { type: "head" },
      }),
    );

    const shas = commitShas(error);
    expect(shas).toHaveLength(1);
    await expectAgentCommits(shas, 1, hostDir);
  });

  it("run() with merge-to-head rejects with the commit, and leaves HEAD alone", async () => {
    const headBefore = await git("rev-parse HEAD", hostDir);

    const error = await rejection(
      run({
        agent,
        sandbox: bindMountSandbox([{ commit: true, drop: true }]),
        cwd: hostDir,
        prompt: "do some work",
        branchStrategy: { type: "merge-to-head" },
      }),
    );

    const shas = commitShas(error);
    expect(shas).toHaveLength(1);
    await expectAgentCommits(shas, 1, hostDir);
    await expect(git("rev-parse HEAD", hostDir)).resolves.toBe(headBefore);
  });

  it("run() with a named branch rejects with the commit, which is on that branch", async () => {
    const error = await rejection(
      run({
        agent,
        sandbox: bindMountSandbox([{ commit: true, drop: true }]),
        cwd: hostDir,
        prompt: "do some work",
        branchStrategy: { type: "branch", branch: "agent/work" },
      }),
    );

    const shas = commitShas(error);
    await expectAgentCommits(shas, 1, hostDir);
    await expect(git("rev-parse refs/heads/agent/work", hostDir)).resolves.toBe(
      shas?.[0],
    );
  });

  // The isolated sandbox here syncs in through `sh` and git bundles in a temp
  // directory, which fails on the Windows runner before the agent runs, as in
  // syncOutPaths.test.ts.
  it.skipIf(process.platform === "win32")(
    "run() on an isolated sandbox rejects with the commit synced to the host",
    async () => {
      const headBefore = await git("rev-parse HEAD", hostDir);

      const error = await rejection(
        run({
          agent,
          sandbox: isolatedSandbox([{ commit: true, drop: true }]),
          cwd: hostDir,
          prompt: "do some work",
          branchStrategy: { type: "merge-to-head" },
        }),
      );

      const shas = commitShas(error);
      expect(shas).toHaveLength(1);
      await expectAgentCommits(shas, 1, hostDir);
      await expect(git("rev-parse HEAD", hostDir)).resolves.toBe(headBefore);
    },
  );

  it("run() over two iterations rejects with the commits of both", async () => {
    const error = await rejection(
      run({
        agent,
        sandbox: bindMountSandbox([
          { commit: true, drop: false },
          { commit: true, drop: true },
        ]),
        cwd: hostDir,
        prompt: "do some work",
        branchStrategy: { type: "branch", branch: "agent/two" },
        maxIterations: 2,
      }),
    );

    const shas = commitShas(error);
    expect(shas).toHaveLength(2);
    await expectAgentCommits(shas, 2, hostDir);
    // About 75 git and sh processes, one after another: 4 to 5 s on the Windows
    // runner.
  }, 30_000);

  it("run() rejects with no commits when the agent made none", async () => {
    const error = await rejection(
      run({
        agent,
        sandbox: bindMountSandbox([{ commit: false, drop: true }]),
        cwd: hostDir,
        prompt: "do some work",
        branchStrategy: { type: "branch", branch: "agent/none" },
      }),
    );

    expect(commitShas(error)).toStrictEqual([]);
  });

  it("createSandbox().run() rejects with the commit", async () => {
    const sandbox = await createSandbox({
      branch: "agent/sandbox",
      sandbox: bindMountSandbox([{ commit: true, drop: true }]),
      cwd: hostDir,
    });
    try {
      const error = await rejection(
        sandbox.run({ agent, prompt: "do some work" }),
      );
      const shas = commitShas(error);
      expect(shas).toHaveLength(1);
      await expectAgentCommits(shas, 1, hostDir);
    } finally {
      await sandbox.close();
    }
  });

  it("createWorktree().run() with merge-to-head rejects with the commit, and leaves HEAD alone", async () => {
    const headBefore = await git("rev-parse HEAD", hostDir);
    const worktree = await createWorktree({
      branchStrategy: { type: "merge-to-head" },
      cwd: hostDir,
    });
    try {
      const error = await rejection(
        worktree.run({
          agent,
          sandbox: bindMountSandbox([{ commit: true, drop: true }]),
          prompt: "do some work",
        }),
      );
      const shas = commitShas(error);
      expect(shas).toHaveLength(1);
      await expectAgentCommits(shas, 1, hostDir);
      await expect(git("rev-parse HEAD", hostDir)).resolves.toBe(headBefore);
    } finally {
      await worktree.close();
    }
  });

  it("run() rejects with the AgentError class, its commits typed", async () => {
    const error = await rejection(
      run({
        agent,
        sandbox: bindMountSandbox([{ commit: true, drop: true }]),
        cwd: hostDir,
        prompt: "do some work",
        branchStrategy: { type: "branch", branch: "agent/typed" },
      }),
    );

    expect(error).toBeInstanceOf(AgentError);
    assert(error instanceof AgentError);
    expect(error.commits?.map((commit) => commit.sha)).toStrictEqual(
      commitShas(error),
    );
  });
});
