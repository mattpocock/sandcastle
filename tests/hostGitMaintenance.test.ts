import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorktree } from "@ai-hero/sandcastle";
import { keptWorktree } from "./helpers/keptWorktree.js";

// The git commands Sandcastle runs on the host start no automatic
// maintenance, which can run what the repository's config names. Here the
// repository is set up so that maintenance would run on the next fetch; the
// "plain git" case shows it does, so the guarded case is meaningful.

const isWindows = process.platform === "win32";

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const [major = 0, minor = 0] = (
  /(?<version>\d+\.\d+)/u.exec(
    execFileSync("git", ["--version"], { encoding: "utf8" }),
  )?.groups?.["version"] ?? "0.0"
)
  .split(".")
  .map(Number);
const hasGit242 = major > 2 || (major === 2 && minor >= 42);

const BRANCH = "feature-x";

describe.skipIf(isWindows || !hasGit242)(
  "host git and automatic maintenance",
  () => {
    let work = "";
    let repo = "";
    let origin = "";

    const reuse = async () =>
      createWorktree({
        branchStrategy: { type: "branch", branch: BRANCH },
        cwd: repo,
      });

    /** Moves origin's branch on, so the next fetch has something to get. */
    const advanceOrigin = (): void => {
      const clone = path.join(work, "clone");
      git(work, "clone", "-q", "-b", BRANCH, origin, clone);
      git(clone, "commit", "-q", "--allow-empty", "-m", "on origin");
      git(clone, "push", "-q", "origin", BRANCH);
    };

    /**
     * Leaves the repo needing maintenance: two packs, a limit of one, and an
     * old unreachable object.
     */
    const needMaintenance = (): void => {
      git(repo, "repack", "-q");
      const loose = git(repo, "hash-object", "-w", "--stdin", "--no-filters");
      const object = path.join(
        repo,
        ".git",
        "objects",
        loose.slice(0, 2),
        loose.slice(2),
      );
      const old = new Date("2020-01-01");
      utimesSync(object, old, old);
      git(repo, "commit", "-q", "--allow-empty", "-m", "second pack");
      git(repo, "repack", "-q");
      git(repo, "config", "gc.autoDetach", "false");
      git(repo, "config", "maintenance.strategy", "gc");
      git(repo, "config", "gc.autoPackLimit", "1");
    };

    const packs = (): Set<string> =>
      new Set(readdirSync(path.join(repo, ".git", "objects", "pack")));

    beforeEach(async () => {
      work = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-maintenance-")));
      repo = path.join(work, "repo");
      origin = path.join(work, "origin.git");
      git(work, "init", "-q", "--bare", "-b", "main", origin);
      git(work, "init", "-q", "-b", "main", repo);
      writeFileSync(path.join(repo, "README.md"), "# repo\n");
      git(repo, "add", ".");
      git(repo, "commit", "-q", "-m", "init");
      git(repo, "remote", "add", "origin", origin);
      git(repo, "push", "-q", "origin", `main:${BRANCH}`);
      await keptWorktree({
        branchStrategy: { type: "branch", branch: BRANCH },
        cwd: repo,
      });
      advanceOrigin();
      needMaintenance();
    }, 30_000);

    afterEach(() => {
      vi.restoreAllMocks();
      rmSync(work, { recursive: true, force: true });
    });

    it("plain git starts maintenance when it fetches", () => {
      const before = packs();

      git(repo, "fetch", "-q", "origin", BRANCH);

      expect(packs()).not.toStrictEqual(before);
    }, 30_000);

    it("starts no maintenance when it fetches to refresh a reused worktree", async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const before = packs();

      const worktree = await reuse();

      expect(git(worktree.worktreePath, "log", "-1", "--format=%s")).toBe(
        "on origin",
      );
      expect(packs()).toStrictEqual(before);
    }, 30_000);
  },
);
