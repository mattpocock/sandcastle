import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BindMountSandboxHandle, Timeouts } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  createWorktree,
  run,
} from "@ai-hero/sandcastle";

// Creating a worktree is a full checkout of the source branch, which can take
// longer than 30 seconds on a slow disk or a repo with large files (#924).
// `timeouts.worktreeCreationMs` sets how long it may take. A `git` placed
// ahead of the real one on PATH holds `git worktree add` until the test
// releases it, and fake timers stand in for the wait, so no test sleeps for
// 30 seconds. POSIX only: the stand-in `git` is a shell script.

const DEFAULT_WORKTREE_CREATION_MS = 30_000;

const COMPLETE = "Done. <promise>COMPLETE</promise>";

const STREAM = [
  { type: "system", subtype: "init", session_id: "sess-slow-worktree" },
  {
    type: "assistant",
    message: { content: [{ type: "text", text: COMPLETE }] },
  },
  { type: "result", subtype: "success", result: COMPLETE },
].map((event) => JSON.stringify(event));

/** A sandbox whose agent completes straight away. */
const sandbox = createBindMountSandboxProvider({
  name: "scripted",
  create: async (options): Promise<BindMountSandboxHandle> => ({
    worktreePath: options.worktreePath,
    exec: async (_command, execOptions) => {
      for (const line of STREAM) {
        execOptions?.onLine?.(line);
      }
      return { stdout: STREAM.join("\n"), stderr: "", exitCode: 0 };
    },
    copyFileIn: async () => undefined,
    copyFileOut: async () => undefined,
    close: async () => undefined,
  }),
});

/** Polls in real time: `node:timers/promises` is not faked by vi.useFakeTimers. */
const waitForFile = async (file: string, triesLeft = 400): Promise<void> => {
  if (existsSync(file)) {
    return;
  }
  if (triesLeft === 0) {
    throw new Error(`${file} never appeared`);
  }
  await sleep(25);
  return waitForFile(file, triesLeft - 1);
};

describe.skipIf(process.platform === "win32")(
  "a slow worktree creation",
  () => {
    let repo = "";
    let binDir = "";
    let started = "";
    let release = "";
    let originalPath: string | undefined;

    beforeEach(() => {
      repo = realpathSync.native(
        mkdtempSync(path.join(tmpdir(), "e2e-slow-worktree-")),
      );
      binDir = realpathSync.native(
        mkdtempSync(path.join(tmpdir(), "slow-git-bin-")),
      );
      started = path.join(binDir, "started");
      release = path.join(binDir, "release");
      const git = (...args: string[]): void => {
        execFileSync("git", args, { cwd: repo, stdio: "ignore" });
      };
      git("init", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# repo\n");
      git("add", ".");
      git("commit", "-m", "init");

      const realGit = execFileSync("sh", ["-c", "command -v git"], {
        encoding: "utf8",
      }).trim();
      const slowGit = path.join(binDir, "git");
      writeFileSync(
        slowGit,
        [
          "#!/bin/sh",
          'case " $* " in',
          '  *" worktree add "*)',
          `    touch '${started}'`,
          `    while [ ! -f '${release}' ]; do sleep 0.02; done`,
          "    ;;",
          "esac",
          `exec '${realGit}' "$@"`,
          "",
        ].join("\n"),
      );
      chmodSync(slowGit, 0o755);
      originalPath = process.env["PATH"];
      process.env["PATH"] = `${binDir}${path.delimiter}${originalPath ?? ""}`;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    afterEach(() => {
      vi.useRealTimers();
      writeFileSync(release, "");
      process.env["PATH"] = originalPath;
      rmSync(repo, { recursive: true, force: true });
      rmSync(binDir, { recursive: true, force: true });
    });

    /**
     * Waits until `git worktree add` is held, advances the clock by
     * `elapsedMs`, then lets git finish. Resolves or rejects as `pending` does.
     */
    const takeTime = async <T>(
      elapsedMs: number,
      pending: Promise<T>,
    ): Promise<T> => {
      // Handled here so a timeout during the wait is not an unhandled rejection.
      pending.catch(() => undefined);
      await waitForFile(started);
      await vi.advanceTimersByTimeAsync(elapsedMs);
      writeFileSync(release, "");
      return pending;
    };

    /** createWorktree() in merge-to-head, its `git worktree add` taking `elapsedMs`. */
    const createTaking = async (elapsedMs: number, timeouts?: Timeouts) =>
      takeTime(
        elapsedMs,
        createWorktree({
          branchStrategy: { type: "merge-to-head" },
          cwd: repo,
          timeouts,
        }),
      );

    it("still times out at 30 seconds by default", async () => {
      await expect(
        createTaking(DEFAULT_WORKTREE_CREATION_MS + 1),
      ).rejects.toThrow("Worktree creation timed out after 30000ms");
    }, 30_000);

    it("lets a creation run past 30 seconds when timeouts.worktreeCreationMs allows it", async () => {
      await using worktree = await createTaking(
        DEFAULT_WORKTREE_CREATION_MS + 1,
        { worktreeCreationMs: 120_000 },
      );

      expect(existsSync(worktree.worktreePath)).toBe(true);
    }, 30_000);

    it("times out at timeouts.worktreeCreationMs when it is lower", async () => {
      await expect(
        createTaking(5001, { worktreeCreationMs: 5000 }),
      ).rejects.toThrow("Worktree creation timed out after 5000ms");
    }, 30_000);

    it("lets run() create its worktree past 30 seconds when timeouts.worktreeCreationMs allows it", async () => {
      const result = await takeTime(
        DEFAULT_WORKTREE_CREATION_MS + 1,
        run({
          agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
          sandbox,
          cwd: repo,
          prompt: "Finish the task.",
          branchStrategy: { type: "merge-to-head" },
          logging: { type: "file", path: path.join(binDir, "run.log") },
          timeouts: { worktreeCreationMs: 120_000 },
        }),
      );

      expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    }, 30_000);
  },
);
