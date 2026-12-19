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

describe.each([
  {
    name: "non-zero exit",
    onSandboxReady: [{ command: "fail-setup" }],
    aborted: 0,
    error: { message: "Command failed (exit 7): fail-setup\nsetup failed" },
  },
  {
    name: "timeout",
    // The other hook must be interrupted without waiting for its 60s timeout.
    onSandboxReady: [
      { command: "slow-setup", timeoutMs: 50 },
      { command: "other-setup" },
    ],
    aborted: 2,
    error: { _tag: "HookTimeoutError", command: "slow-setup", timeoutMs: 50 },
  },
])("sandbox onSandboxReady: $name", ({ onSandboxReady, aborted, error }) => {
  const hooks = { sandbox: { onSandboxReady } };
  let repo = "";
  let closes = 0;
  let abortedAtClose = 0;

  const provider = (): SandboxProvider =>
    createBindMountSandboxProvider({
      name: "failing-hook",
      create: async (options) => {
        const signals: AbortSignal[] = [];
        return {
          worktreePath: options.worktreePath,
          exec: async (command, opts) => {
            if (command === "slow-setup" || command === "other-setup") {
              if (opts?.signal) signals.push(opts.signal);
              return new Promise<never>(() => {});
            }
            return command === "fail-setup"
              ? { stdout: "", stderr: "setup failed", exitCode: 7 }
              : { stdout: "", stderr: "", exitCode: 0 };
          },
          copyFileIn: async () => {},
          copyFileOut: async () => {},
          close: async () => {
            closes++;
            abortedAtClose = signals.filter((signal) => signal.aborted).length;
          },
        };
      },
    });

  beforeEach(() => {
    closes = 0;
    abortedAtClose = 0;
    repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), "e2e-hook-")));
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

  const openWorktree = async () =>
    createWorktree({
      branchStrategy: { type: "branch", branch: "failing-hook" },
      cwd: repo,
    });
  const openSandbox = async () =>
    createSandbox({
      branch: "failing-hook",
      cwd: repo,
      sandbox: provider(),
      hooks,
    });

  it("rejects createSandbox(), closes the sandbox and removes the clean worktree", async () => {
    await expect(openSandbox()).rejects.toMatchObject(error);

    expect(closes).toBe(1);
    expect(abortedAtClose).toBe(aborted);
    expect(
      existsSync(path.join(repo, ".sandcastle", "worktrees", "failing-hook")),
    ).toBe(false);
  }, 30_000);

  it("preserves uncommitted changes and releases the lock on a reused worktree", async () => {
    const first = await openWorktree();
    writeFileSync(path.join(first.worktreePath, "wip.txt"), "unfinished");
    await first.close();

    await expect(openSandbox()).rejects.toMatchObject(error);

    const reopened = await openWorktree();
    try {
      expect(
        readFileSync(path.join(reopened.worktreePath, "wip.txt"), "utf8"),
      ).toBe("unfinished");
    } finally {
      await reopened.close();
    }
  }, 30_000);

  it("rejects worktree.createSandbox() and closes the sandbox, keeping the worktree", async () => {
    const worktree = await openWorktree();
    try {
      await expect(
        worktree.createSandbox({ sandbox: provider(), hooks }),
      ).rejects.toMatchObject(error);

      expect(closes).toBe(1);
      expect(abortedAtClose).toBe(aborted);
      expect(existsSync(worktree.worktreePath)).toBe(true);
    } finally {
      await worktree.close();
    }
  }, 30_000);
});
