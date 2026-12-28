import { spawnSync } from "node:child_process";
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
import type { Sandbox } from "@ai-hero/sandcastle";
import { createSandbox } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { bwrapContainer, bwrapWorks } from "./helpers/bwrapContainer.js";

// #854: a container sandbox mounts its worktree at /home/agent/workspace, not
// at its host path, and the repo's .git (writable) at its host path. Each
// linked worktree's record in .git/worktrees/<name> names the worktree's host
// path, which isn't there in the sandbox, so git in the sandbox took every
// worktree for one deleted by hand: `git worktree prune` deleted their records
// on the host, and `git worktree repair` rewrote the sandbox's own. The host's
// `git worktree` commands and the sandbox's teardown failed afterwards, and the
// worktree was left behind.
//
// The provider here lays mounts out as Docker and Podman do (see
// helpers/bwrapContainer.ts), with real git and real bind mounts.

const git = (cwd: string, ...args: string[]): string => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
};

/** The `worktree` and `prunable` lines of `git worktree list --porcelain`. */
const worktreeList = (cwd: string): Set<string> =>
  new Set(
    git(cwd, "worktree", "list", "--porcelain")
      .split("\n")
      .filter(
        (line) => line.startsWith("worktree ") || line.startsWith("prunable"),
      ),
  );

const execOut = async (sandbox: Sandbox, command: string) => {
  const result = await sandbox.exec(command);
  return {
    exitCode: result.exitCode,
    output: `${result.stdout}${result.stderr}`.trim(),
  };
};

describe.skipIf(!bwrapWorks())(
  "git in a container sandbox and the host's worktree records (#854)",
  () => {
    let root: string;
    let repo: string;
    const open: Sandbox[] = [];

    beforeEach(() => {
      root = realpathSync(mkdtempSync(path.join(tmpdir(), "records-")));
      repo = path.join(root, "repo");
      spawnSync("mkdir", [repo]);
      git(repo, "init", "-q", "-b", "main");
      git(repo, "config", "user.email", "test@example.com");
      git(repo, "config", "user.name", "Test");
      writeFileSync(path.join(repo, "a.txt"), "a\n");
      git(repo, "add", ".");
      git(repo, "commit", "-qm", "init");
    });

    afterEach(async () => {
      await Promise.all(
        open.splice(0).map(async (s) => s.close().catch(() => undefined)),
      );
      rmSync(root, { recursive: true, force: true });
    });

    const sandboxOn = async (branch: string): Promise<Sandbox> => {
      const sandbox = await createSandbox({
        branch,
        cwd: repo,
        sandbox: bwrapContainer(),
      });
      open.push(sandbox);
      return sandbox;
    };

    it("sees its worktree where it is mounted, so git worktree repair has nothing to rewrite", async () => {
      const sandbox = await sandboxOn("feature");
      const record = path.join(repo, ".git", "worktrees", "feature", "gitdir");
      const before = readFileSync(record, "utf8");

      const list = await execOut(sandbox, "git worktree list --porcelain");
      expect(list.output).toContain("worktree /home/agent/workspace\n");
      expect(list.output).not.toContain("prunable");

      await expect(
        execOut(sandbox, "git worktree repair"),
      ).resolves.toStrictEqual({
        exitCode: 0,
        output: "",
      });
      expect(readFileSync(record, "utf8")).toBe(before);
      expect(worktreeList(repo)).toStrictEqual(
        new Set([`worktree ${repo}`, `worktree ${sandbox.worktreePath}`]),
      );
    });

    it("prunes no worktree's record, its own or another's, and close() still removes its worktree", async () => {
      const sibling = path.join(root, "sibling");
      git(repo, "worktree", "add", "-q", "-b", "sibling", sibling);
      const other = await sandboxOn("other");
      const sandbox = await sandboxOn("feature");

      await expect(
        execOut(sandbox, "git worktree prune -v"),
      ).resolves.toStrictEqual({
        exitCode: 0,
        output: "",
      });

      expect(worktreeList(repo)).toStrictEqual(
        new Set([
          `worktree ${repo}`,
          `worktree ${other.worktreePath}`,
          `worktree ${sandbox.worktreePath}`,
          `worktree ${sibling}`,
        ]),
      );
      for (const dir of [sandbox.worktreePath, other.worktreePath, sibling]) {
        expect(git(dir, "status", "--porcelain")).toBe("");
      }

      await expect(sandbox.close()).resolves.toStrictEqual({
        preservedWorktreePath: undefined,
      });
      await expect(other.close()).resolves.toStrictEqual({
        preservedWorktreePath: undefined,
      });
      expect(existsSync(sandbox.worktreePath)).toBe(false);
      expect(existsSync(other.worktreePath)).toBe(false);
      expect(worktreeList(repo)).toStrictEqual(
        new Set([`worktree ${repo}`, `worktree ${sibling}`]),
      );
    });

    it("under head, in a linked worktree, prunes and rewrites no record either", async () => {
      const linked = path.join(root, "linked");
      git(repo, "worktree", "add", "-q", "-b", "linked", linked);
      const sandbox = await createSandbox({
        branchStrategy: { type: "head" },
        cwd: linked,
        sandbox: bwrapContainer(),
      });
      open.push(sandbox);

      await expect(
        execOut(sandbox, "git worktree prune -v && git worktree repair"),
      ).resolves.toStrictEqual({ exitCode: 0, output: "" });

      expect(worktreeList(repo)).toStrictEqual(
        new Set([`worktree ${repo}`, `worktree ${linked}`]),
      );
      // Only the empty .sandcastle/.env a head sandbox gets, read-only.
      expect(
        git(linked, "status", "--porcelain", "--untracked-files=all"),
      ).toBe("?? .sandcastle/.env");
    });

    it("leaves bwrap() alone: it mounts the worktree at its host path, and the record's gitdir stays read-only there", async () => {
      const sandbox = await createSandbox({
        branch: "feature",
        cwd: repo,
        sandbox: bwrap(),
      });
      open.push(sandbox);
      const record = path.join(repo, ".git", "worktrees", "feature", "gitdir");
      const before = readFileSync(record, "utf8");

      const list = await execOut(sandbox, "git worktree list --porcelain");
      expect(list.output).toContain(`worktree ${sandbox.worktreePath}\n`);
      expect(list.output).not.toContain("prunable");
      const write = await execOut(sandbox, `printf x > '${record}'`);
      expect(write.exitCode).not.toBe(0);
      expect(readFileSync(record, "utf8")).toBe(before);
    });
  },
);
