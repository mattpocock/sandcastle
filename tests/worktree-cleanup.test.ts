import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorktree } from "@ai-hero/sandcastle";

// A sandbox can write to its worktree and to git's record of it
// (`.git/worktrees/<name>`). Cleanup moves each out of there before it
// deletes anything in it, and never deletes through a symlink.

// The tests' own git starts no automatic maintenance: it would prune broken
// records itself, in the background, and race with what's tested here.
const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    "git",
    ["-c", "maintenance.auto=false", "-c", "gc.auto=0", ...args],
    { cwd, encoding: "utf8" },
  ).trim();

const isRoot = process.getuid?.() === 0;

describe.skipIf(process.platform === "win32")("worktree cleanup", () => {
  let work = "";
  let repo = "";
  let elsewhere = "";
  /** A read-only directory a test made, for cleanup to give back. */
  let readonlyDirs: string[] = [];

  const branchWorktree = async (branch: string) =>
    createWorktree({
      branchStrategy: { type: "branch", branch },
      cwd: repo,
    });

  beforeEach(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-wt-cleanup-")));
    repo = path.join(work, "repo");
    elsewhere = path.join(work, "elsewhere");
    mkdirSync(repo);
    mkdirSync(path.join(elsewhere, "project"), { recursive: true });
    writeFileSync(path.join(elsewhere, "project", "kept.txt"), "kept\n");
    git(repo, "init", "-b", "main");
    writeFileSync(path.join(repo, ".gitignore"), "ignored/\n.sandcastle/\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "init");
    readonlyDirs = [];
  }, 30_000);

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of readonlyDirs) {
      execFileSync("chmod", ["-R", "u+w", dir]);
    }
    rmSync(work, { recursive: true, force: true });
  });

  it("leaves nothing behind when it closes a worktree", async () => {
    const worktree = await branchWorktree("one");

    await worktree.close();

    expect(
      readdirSync(path.join(repo, ".sandcastle", "worktrees")),
    ).toStrictEqual([]);
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
  }, 30_000);

  it.skipIf(isRoot)(
    "moves a worktree away before it deletes anything in it",
    async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const worktree = await branchWorktree("one");
      // Something in it can't be deleted, so the deletion can't finish.
      const ignored = path.join(worktree.worktreePath, "ignored");
      mkdirSync(ignored);
      writeFileSync(path.join(ignored, "file.txt"), "generated\n");
      chmodSync(ignored, 0o555);
      readonlyDirs = [path.join(repo, ".sandcastle")];

      await worktree.close();

      expect(existsSync(worktree.worktreePath)).toBe(false);
      expect(warn.mock.calls.join("\n")).toContain("Could not delete");
      // Git has let go of the branch too, so the next worktree can have it.
      const again = await branchWorktree("one");
      expect(again.branch).toBe("one");
    },
    30_000,
  );

  it("keeps a worktree someone locked", async () => {
    const worktree = await branchWorktree("one");
    git(repo, "worktree", "lock", worktree.worktreePath);

    await worktree.close();

    expect(existsSync(path.join(worktree.worktreePath, ".gitignore"))).toBe(
      true,
    );
    expect(git(repo, "worktree", "list")).toContain(worktree.worktreePath);
  }, 30_000);

  it("prunes the record of a worktree whose directory has gone", async () => {
    const gone = await branchWorktree("one");
    rmSync(gone.worktreePath, { recursive: true });

    await branchWorktree("two");

    expect(readdirSync(path.join(repo, ".git", "worktrees"))).toStrictEqual([
      "two",
    ]);
  }, 30_000);

  it("prunes a symlink among git's worktree records without touching what it points at", async () => {
    await branchWorktree("one");
    const link = path.join(repo, ".git", "worktrees", "link");
    symlinkSync(path.join(elsewhere, "project"), link);

    await branchWorktree("two");

    expect(lstatSync(link, { throwIfNoEntry: false })).toBeUndefined();
    expect(existsSync(path.join(elsewhere, "project", "kept.txt"))).toBe(true);
  }, 30_000);

  it("keeps a live worktree's record, whatever another record is named", async () => {
    const live = await branchWorktree("one");
    mkdirSync(path.join(repo, ".git", "worktrees", "one: x"));

    await branchWorktree("two");

    expect(existsSync(path.join(repo, ".git", "worktrees", "one"))).toBe(true);
    expect(git(repo, "worktree", "list")).toContain(live.worktreePath);
  }, 30_000);

  it.each([
    {
      link: ".sandcastle",
      at: () => path.join(repo, ".sandcastle"),
      worktreesDir: () => path.join(elsewhere, "worktrees"),
    },
    {
      link: ".sandcastle/worktrees",
      at: () => path.join(repo, ".sandcastle", "worktrees"),
      worktreesDir: () => elsewhere,
    },
  ])(
    "with $link leading outside the repo, unrelated dirs there survive a prune",
    async ({ at, worktreesDir }) => {
      mkdirSync(path.dirname(at()), { recursive: true });
      symlinkSync(elsewhere, at());
      const unrelated = path.join(worktreesDir(), "unrelated");
      mkdirSync(unrelated, { recursive: true });
      writeFileSync(path.join(unrelated, "kept.txt"), "kept\n");

      const one = await branchWorktree("one");
      const two = await branchWorktree("two");
      await one.close();
      await two.close();

      expect(existsSync(path.join(unrelated, "kept.txt"))).toBe(true);
      expect(existsSync(path.join(elsewhere, "project", "kept.txt"))).toBe(
        true,
      );
      // Nothing of the worktrees or their records is left there.
      expect(
        readdirSync(worktreesDir()).filter((entry) => entry !== "project"),
      ).toStrictEqual(["unrelated"]);
      expect(
        readdirSync(path.join(repo, ".git")).filter((entry) =>
          entry.startsWith(".closing-"),
        ),
      ).toStrictEqual([]);
      expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
    },
    30_000,
  );

  it("manages worktrees in a repo reached through a symlinked folder", async () => {
    // As macOS's temp dir is: /var leads to /private/var.
    const linked = path.join(work, "linked");
    symlinkSync(work, linked);
    repo = path.join(linked, "repo");

    const worktree = await branchWorktree("one");
    await worktree.close();

    expect(
      readdirSync(path.join(work, "repo", ".sandcastle", "worktrees")),
    ).toStrictEqual([]);
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
  }, 30_000);

  it("refuses to manage worktrees when their records are kept behind a symlink", async () => {
    symlinkSync(elsewhere, path.join(repo, ".git", "worktrees"));

    await expect(branchWorktree("one")).rejects.toThrow(
      /\.git\/worktrees is a symlink/u,
    );

    expect(readdirSync(elsewhere)).toStrictEqual(["project"]);
    expect(existsSync(path.join(elsewhere, "project", "kept.txt"))).toBe(true);
  }, 30_000);
});
