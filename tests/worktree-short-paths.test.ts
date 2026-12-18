import { execFileSync, execSync } from "node:child_process";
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
import { createWorktree } from "@ai-hero/sandcastle";
import { keptWorktree } from "./helpers/keptWorktree.js";

// On Windows a directory can have two names: its long name and an 8.3 short
// alias (`C:\Users\RUNNER~1\...` on the GitHub runner, whose temp dir is
// spelled that way). git always prints the long name, so a repo reached
// through its short alias must still name the same worktrees. When it
// didn't, a second worktree created from the short spelling pruned the first
// one as an orphan, deleting its uncommitted files (#1381).
//
// Windows only: other platforms have no 8.3 aliases.

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** Windows' 8.3 short spelling of `p`, as `cmd`'s `%~s` modifier gives it. */
const shortPathOf = (p: string): string =>
  execSync(`for %I in ("${p}") do @echo %~sI`, {
    shell: "cmd.exe",
    encoding: "utf8",
  }).trim();

/** Whether the volume holding `p` makes 8.3 names, for the failure message. */
const eightDotThreeStatus = (p: string): string => {
  try {
    return execFileSync("fsutil", ["8dot3name", "query", p.slice(0, 2)], {
      encoding: "utf8",
    }).trim();
  } catch (error) {
    return `fsutil 8dot3name query failed: ${String(error)}`;
  }
};

describe.runIf(process.platform === "win32")(
  "createWorktree() with an 8.3 short path in cwd",
  () => {
    let repo = "";
    let shortRepo = "";

    beforeEach(() => {
      // A long folder name, so Windows gives it a short alias.
      repo = realpathSync.native(
        mkdtempSync(path.join(tmpdir(), "e2e-worktree-short-path-")),
      );
      shortRepo = shortPathOf(repo);
      git(repo, "init", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# repo\n");
      git(repo, "add", ".");
      git(repo, "commit", "-m", "init");
    }, 30_000);

    afterEach(() => {
      rmSync(repo, { recursive: true, force: true });
    });

    // Fails, rather than skips, when the runner can't make a short alias:
    // every other test here would then pass without testing anything.
    it("starts from a short path that names the repo", () => {
      expect(
        shortRepo,
        `no 8.3 short path for ${repo}. ${eightDotThreeStatus(repo)}`,
      ).not.toBe(repo);
      expect(shortRepo).toMatch(/~\d/u);
      expect(realpathSync.native(shortRepo)).toBe(repo);
    });

    it("keeps a live worktree and its uncommitted files when it prunes stray directories", async () => {
      const live = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
      });
      const kept = path.join(live.worktreePath, "kept.txt");
      writeFileSync(kept, "work in progress\n");

      await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-y" },
        cwd: shortRepo,
      });

      expect(readFileSync(kept, "utf8")).toBe("work in progress\n");
    }, 30_000);

    it("reuses the worktree it made for a branch", async () => {
      const first = await keptWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
      });

      const second = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: shortRepo,
      });

      expect(second.worktreePath).toBe(first);
    }, 30_000);

    it("closes a worktree it made from a short path", async () => {
      const worktree = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: shortRepo,
      });

      await worktree.close();

      expect(existsSync(worktree.worktreePath)).toBe(false);
    }, 30_000);
  },
);
