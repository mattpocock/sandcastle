import { execFileSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";
import {
  createBindMountSandboxProvider,
  createSandbox,
  createWorktree,
  interactive,
  pi,
  run,
} from "@ai-hero/sandcastle";
import { openWorktreeInChild } from "./helpers/worktreeOpener.js";

// A branch's worktree belongs to one run at a time (ADR 0007). Two runs that
// open the same branch used to share one worktree, and the first run's clean
// close() then deleted it under the second (#1923). Now the second open fails
// fast with "Worktree is in use by process <PID>", a lock left by a process
// that died is cleared, and close() hands the worktree back. The other
// process here is a real one, so the windows CI job checks that the
// process-liveness test works there too.

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const BRANCH = "feature/auth";

/** A sandbox provider that must never be reached: the open fails first. */
const unreachableSandbox = createBindMountSandboxProvider({
  name: "unreachable",
  create: async () => {
    throw new Error("the sandbox was started on a worktree in use");
  },
});

describe("a worktree in use by another run", () => {
  let repo = "";
  let children: ChildProcess[] = [];

  const open = async () =>
    createWorktree({
      branchStrategy: { type: "branch", branch: BRANCH },
      cwd: repo,
    });

  const inUseBy = (pid: number | undefined) =>
    `Worktree is in use by process ${String(pid)}`;

  beforeEach(() => {
    repo = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-wt-lock-")),
    );
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "a@b.c");
    git(repo, "config", "user.name", "t");
    writeFileSync(path.join(repo, "a.txt"), "x\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "init");
    children = [];
  }, 30_000);

  afterEach(async () => {
    await Promise.all(
      children
        .filter((child) => child.exitCode === null && child.signalCode === null)
        .map(async (child) => {
          const exited = once(child, "exit");
          child.kill();
          await exited;
        }),
    );
    rmSync(repo, { recursive: true, force: true });
  });

  it("refuses a second process the worktree this one is using, and keeps it after close()", async () => {
    const first = await open();

    const second = await openWorktreeInChild(repo, BRANCH, "exit");

    assert(!second.result.ok, "the second open succeeded");
    expect(second.result.error).toContain(inUseBy(process.pid));
    expect(existsSync(path.join(first.worktreePath, "a.txt"))).toBe(true);
    await first.close();
  }, 60_000);

  it("refuses this process a worktree another live process is using", async () => {
    const holder = await openWorktreeInChild(repo, BRANCH, "hold");
    children.push(holder.child);
    expect(holder.result.ok).toBe(true);

    await expect(open()).rejects.toThrow(inUseBy(holder.child.pid));
  }, 60_000);

  it("gives the worktree back when a process exits without close()", async () => {
    const crashed = await openWorktreeInChild(repo, BRANCH, "exit");
    expect(crashed.result.ok).toBe(true);

    const worktree = await open();

    expect(crashed.result).toStrictEqual({
      ok: true,
      path: worktree.worktreePath,
    });
    await worktree.close();
  }, 60_000);

  it("clears a lock left by a process that was killed, and opens the worktree", async () => {
    const holder = await openWorktreeInChild(repo, BRANCH, "hold");
    expect(holder.result.ok).toBe(true);
    const exited = once(holder.child, "exit");
    holder.child.kill();
    await exited;

    const worktree = await open();

    expect(holder.result).toStrictEqual({
      ok: true,
      path: worktree.worktreePath,
    });
    await worktree.close();
  }, 60_000);

  it("releases the lock when close() preserves a dirty worktree, so a later open reuses it", async () => {
    const first = await open();
    writeFileSync(path.join(first.worktreePath, "wip.txt"), "wip\n");
    const { preservedWorktreePath } = await first.close();
    expect(preservedWorktreePath).toBe(first.worktreePath);

    const later = await openWorktreeInChild(repo, BRANCH, "exit");

    expect(later.result).toStrictEqual({ ok: true, path: first.worktreePath });
  }, 60_000);

  it("releases the lock when close() removes a clean worktree, so a later open goes ahead", async () => {
    const first = await open();
    await first.close();

    const later = await openWorktreeInChild(repo, BRANCH, "exit");

    expect(later.result).toStrictEqual({ ok: true, path: first.worktreePath });
  }, 60_000);

  it("refuses a second open in the same process until the first is closed", async () => {
    const first = await open();

    await expect(open()).rejects.toThrow(inUseBy(process.pid));

    await first.close();
    const second = await open();
    expect(second.worktreePath).toBe(first.worktreePath);
    await second.close();
  }, 60_000);

  it("refuses createSandbox(), run() and interactive() a worktree in use", async () => {
    const first = await open();

    await expect(
      createSandbox({ branch: BRANCH, sandbox: unreachableSandbox, cwd: repo }),
    ).rejects.toThrow(inUseBy(process.pid));
    await expect(
      run({
        agent: pi("test-model"),
        sandbox: unreachableSandbox,
        branchStrategy: { type: "branch", branch: BRANCH },
        prompt: "do some work",
        cwd: repo,
      }),
    ).rejects.toThrow(inUseBy(process.pid));
    await expect(
      interactive({
        agent: pi("test-model"),
        sandbox: unreachableSandbox,
        branchStrategy: { type: "branch", branch: BRANCH },
        prompt: "do some work",
        cwd: repo,
      }),
    ).rejects.toThrow(inUseBy(process.pid));

    expect(existsSync(path.join(first.worktreePath, "a.txt"))).toBe(true);
    await first.close();
  }, 60_000);

  it("gives the lock back when createSandbox(), run() or interactive() fail to start", async () => {
    const started = "the sandbox was started on a worktree in use";
    await expect(
      createSandbox({ branch: BRANCH, sandbox: unreachableSandbox, cwd: repo }),
    ).rejects.toThrow(started);
    await expect(
      run({
        agent: pi("test-model"),
        sandbox: unreachableSandbox,
        branchStrategy: { type: "branch", branch: BRANCH },
        prompt: "do some work",
        cwd: repo,
      }),
    ).rejects.toThrow(started);
    await expect(
      interactive({
        agent: pi("test-model"),
        sandbox: unreachableSandbox,
        branchStrategy: { type: "branch", branch: BRANCH },
        prompt: "do some work",
        cwd: repo,
      }),
    ).rejects.toThrow(started);

    const later = await openWorktreeInChild(repo, BRANCH, "exit");

    expect(later.result.ok).toBe(true);
  }, 60_000);

  it("clears a lock with this process's pid that this process never took (a pid reused in a new container)", async () => {
    const locks = path.join(repo, ".sandcastle", "locks");
    mkdirSync(locks, { recursive: true });
    writeFileSync(
      path.join(locks, "feature-auth.lock"),
      JSON.stringify({
        pid: process.pid,
        branch: BRANCH,
        acquiredAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const worktree = await open();

    expect(existsSync(path.join(worktree.worktreePath, "a.txt"))).toBe(true);
    await worktree.close();
  }, 60_000);

  it("prunes a dead process's lock when another branch opens, and keeps a live one's", async () => {
    const locks = path.join(repo, ".sandcastle", "locks");
    const live = await openWorktreeInChild(repo, "live", "hold");
    children.push(live.child);
    const killed = await openWorktreeInChild(repo, "killed", "hold");
    const exited = once(killed.child, "exit");
    killed.child.kill();
    await exited;
    expect(new Set(readdirSync(locks))).toStrictEqual(
      new Set(["killed.lock", "live.lock"]),
    );

    const other = await createWorktree({
      branchStrategy: { type: "branch", branch: "other" },
      cwd: repo,
    });
    await other.close();

    expect(readdirSync(locks)).toStrictEqual(["live.lock"]);
  }, 60_000);
});
