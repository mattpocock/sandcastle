import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SandboxProvider } from "@ai-hero/sandcastle";
import {
  createBindMountSandboxProvider,
  createSandbox,
  createWorktree,
} from "@ai-hero/sandcastle";

// A sandbox `onSandboxReady` hook that outlives its `timeoutMs` fails sandbox
// creation the way it fails run(): createSandbox() and worktree.createSandbox()
// reject with the hook's timeout error, kill the hung command, and close the
// sandbox that just started. Without this, a hung setup command (say, a stuck
// `npm install`) blocks sandbox creation forever.

const hooks = {
  sandbox: { onSandboxReady: [{ command: "hang", timeoutMs: 200 }] },
} as const;

/** The error run() gives for the same hook. */
const timedOut = "Hook 'hang' timed out after 200ms";

/** Longer than the hook's timeout, so a hang fails the test instead of CI. */
const TEST_BOUND_MS = 5000;

/** Rejects if `promise` is still pending after TEST_BOUND_MS. */
const bounded = async <T>(promise: Promise<T>): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => {
        reject(new Error(`still pending after ${TEST_BOUND_MS}ms`));
      }, TEST_BOUND_MS).unref();
    }),
  ]);

describe("a sandbox onSandboxReady hook that outlives its timeoutMs", () => {
  let repo = "";
  /** What happened to the sandbox, in order: "killed hang", "closed". */
  let events: string[] = [];
  /** Ends each `hang` still running, so a red run doesn't leak it. */
  let releases: (() => void)[] = [];
  /** The commands the provider was given a signal for. */
  let signalled: string[] = [];

  /** A provider whose sandbox runs `hang` until it is killed. */
  const provider = (): SandboxProvider =>
    createBindMountSandboxProvider({
      name: "hung-hook",
      create: async (options) => ({
        worktreePath: options.worktreePath,
        exec: async (command, execOptions) => {
          if (execOptions?.signal !== undefined) {
            signalled.push(command);
          }
          if (command !== "hang") {
            return { stdout: "", stderr: "", exitCode: 0 };
          }
          return new Promise((resolve, reject) => {
            releases.push(() => {
              resolve({ stdout: "", stderr: "", exitCode: 0 });
            });
            execOptions?.signal?.addEventListener("abort", () => {
              events.push("killed hang");
              reject(new Error("hang was killed"));
            });
          });
        },
        copyFileIn: async () => {},
        copyFileOut: async () => {},
        close: async () => {
          events.push("closed");
        },
      }),
    });

  beforeEach(() => {
    events = [];
    releases = [];
    signalled = [];
    repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), "e2e-hang-")));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    for (const release of releases) {
      release();
    }
    rmSync(repo, { recursive: true, force: true });
  });

  it("rejects createSandbox(), kills the command, closes the sandbox and removes the clean worktree", async () => {
    await expect(
      bounded(
        createSandbox({
          branch: "hung-hook",
          cwd: repo,
          sandbox: provider(),
          hooks,
        }),
      ),
    ).rejects.toThrow(timedOut);

    expect(events).toStrictEqual(["killed hang", "closed"]);
    expect(
      existsSync(path.join(repo, ".sandcastle", "worktrees", "hung-hook")),
    ).toBe(false);
    // Only the hook is cancellable: a signal changes how a provider starts a command.
    expect(signalled).toStrictEqual(["hang"]);
  }, 30_000);

  it("rejects createSandbox() on a reopened worktree and keeps its uncommitted edits", async () => {
    const first = await createSandbox({
      branch: "hung-hook",
      cwd: repo,
      sandbox: provider(),
    });
    const edit = path.join(first.worktreePath, "edit.txt");
    writeFileSync(edit, "uncommitted\n");
    await first.close();
    events = [];

    await expect(
      bounded(
        createSandbox({
          branch: "hung-hook",
          cwd: repo,
          sandbox: provider(),
          hooks,
        }),
      ),
    ).rejects.toThrow(timedOut);

    expect(events).toStrictEqual(["killed hang", "closed"]);
    expect(readFileSync(edit, "utf8")).toBe("uncommitted\n");
  }, 30_000);

  it("rejects worktree.createSandbox(), kills the command and closes the sandbox, keeping the worktree", async () => {
    const worktree = await createWorktree({
      branchStrategy: { type: "branch", branch: "hung-hook" },
      cwd: repo,
    });
    try {
      await expect(
        bounded(worktree.createSandbox({ sandbox: provider(), hooks })),
      ).rejects.toThrow(timedOut);

      expect(events).toStrictEqual(["killed hang", "closed"]);
      expect(existsSync(worktree.worktreePath)).toBe(true);
    } finally {
      await worktree.close();
    }
  }, 30_000);
});
