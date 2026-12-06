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
import { createWorktree, type Timeouts } from "@ai-hero/sandcastle";

// Creating a worktree is a full checkout of the source branch, which can take
// longer than 30 seconds on a slow disk or a repo with large files (#924).
// `timeouts.worktreeCreationMs` sets how long it may take. A `git` placed
// ahead of the real one on PATH holds `git worktree add` until the test
// releases it, and fake timers stand in for the wait, so no test sleeps for
// 30 seconds. POSIX only: the stand-in `git` is a shell script.

const DEFAULT_WORKTREE_CREATION_MS = 30_000;

/** Polls in real time: `node:timers/promises` is not faked by vi.useFakeTimers. */
const waitForFile = async (file: string): Promise<void> => {
  for (let i = 0; i < 400 && !existsSync(file); i++) {
    await sleep(25);
  }
  if (!existsSync(file)) {
    throw new Error(`${file} never appeared`);
  }
};

describe.skipIf(process.platform === "win32")(
  "createWorktree() and a slow worktree creation",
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

    /** Starts createWorktree(), waits until `git worktree add` is held, then advances the clock by `elapsedMs`. */
    const createTaking = async (elapsedMs: number, timeouts?: Timeouts) => {
      const created = createWorktree({
        branchStrategy: { type: "merge-to-head" },
        cwd: repo,
        timeouts,
      }).then(
        (worktree) => ({ ok: true as const, worktree }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      await waitForFile(started);
      await vi.advanceTimersByTimeAsync(elapsedMs);
      writeFileSync(release, "");
      return created;
    };

    it("still times out at 30 seconds by default", async () => {
      const result = await createTaking(DEFAULT_WORKTREE_CREATION_MS + 1);

      expect(String(result.ok ? "created" : result.error)).toContain(
        "Worktree creation timed out after 30000ms",
      );
    }, 30_000);

    it("lets a creation run past 30 seconds when timeouts.worktreeCreationMs allows it", async () => {
      const result = await createTaking(DEFAULT_WORKTREE_CREATION_MS + 1, {
        worktreeCreationMs: 120_000,
      });

      expect(result.ok ? "created" : String(result.error)).toBe("created");
      if (result.ok) {
        expect(existsSync(result.worktree.worktreePath)).toBe(true);
        await result.worktree.close();
      }
    }, 30_000);

    it("times out at timeouts.worktreeCreationMs when it is lower", async () => {
      const result = await createTaking(5_001, { worktreeCreationMs: 5_000 });
      if (result.ok) {
        await result.worktree.close();
      }

      expect(String(result.ok ? "created" : result.error)).toContain(
        "Worktree creation timed out after 5000ms",
      );
    }, 30_000);
  },
);
