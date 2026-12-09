import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  BindMountCreateOptions,
  BindMountSandboxHandle,
} from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  createSandbox,
  createWorktree,
  interactive,
  run,
} from "@ai-hero/sandcastle";

// #996, #1597: when the host repo is itself a linked worktree, its `.git` is
// a pointer file. A sandbox on a new worktree must not mount that file: the
// sandbox works in its own worktree, and on Windows the file was mounted at
// its drive-letter path ("C:/…/.git"), which Docker rejects ("too many
// colons"). These run on every platform, Windows CI included.

type Mount = BindMountCreateOptions["mounts"][number];

/** A bind-mount provider that records the mounts of each sandbox it creates. */
const recordingProvider = () => {
  const recorded: Mount[][] = [];
  const provider = createBindMountSandboxProvider({
    name: "recording",
    create: async (options): Promise<BindMountSandboxHandle> => {
      recorded.push([...options.mounts]);
      return {
        worktreePath: options.worktreePath,
        exec: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
        interactiveExec: async () => ({ exitCode: 0 }),
        copyFileIn: async () => undefined,
        copyFileOut: async () => undefined,
        close: async () => undefined,
      };
    },
  });
  return { provider, recorded };
};

const isWindowsPath = (p: string): boolean =>
  /^[A-Za-z]:/u.test(p) || p.includes("\\");

describe("a sandbox started from a linked worktree", () => {
  let root = "";
  let linked = "";

  /** The mounts that bring in the linked host's own `.git`, or a Windows sandbox path. */
  const strayMounts = (recorded: readonly Mount[][]) => {
    const hostDotGit = path.join(linked, ".git");
    expect(recorded).toHaveLength(1);
    return (recorded[0] ?? []).filter(
      (m) => m.hostPath === hostDotGit || isWindowsPath(m.sandboxPath),
    );
  };

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "e2e-linked-")));
    const main = path.join(root, "main");
    linked = path.join(root, "linked");
    execFileSync("git", ["init", "-b", "main", main], { stdio: "ignore" });
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: main, stdio: "ignore" });
    };
    writeFileSync(path.join(main, "a.txt"), "a");
    git("add", ".");
    git("commit", "-m", "init");
    git("worktree", "add", "-b", "linked", linked);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const agent = () => claudeCode("claude-opus-5-5", { captureSessions: false });
  const logging = () =>
    ({
      type: "file",
      path: path.join(root, "run.log"),
    }) as const;

  it("run() mounts no stray .git", async () => {
    const { provider, recorded } = recordingProvider();
    await run({
      agent: agent(),
      sandbox: provider,
      cwd: linked,
      prompt: "Finish the task.",
      branchStrategy: { type: "branch", branch: "w" },
      logging: logging(),
    });
    expect(strayMounts(recorded)).toStrictEqual([]);
  });

  it("createSandbox() mounts no stray .git", async () => {
    const { provider, recorded } = recordingProvider();
    const sandbox = await createSandbox({
      branch: "w",
      cwd: linked,
      sandbox: provider,
    });
    await sandbox.close();
    expect(strayMounts(recorded)).toStrictEqual([]);
  });

  it("interactive() mounts no stray .git", async () => {
    const { provider, recorded } = recordingProvider();
    await interactive({
      agent: agent(),
      sandbox: provider,
      cwd: linked,
      prompt: "Finish the task.",
      branchStrategy: { type: "branch", branch: "w" },
    });
    expect(strayMounts(recorded)).toStrictEqual([]);
  });

  it("createWorktree()'s run() mounts no stray .git", async () => {
    const { provider, recorded } = recordingProvider();
    const worktree = await createWorktree({
      branchStrategy: { type: "branch", branch: "w" },
      cwd: linked,
    });
    try {
      await worktree.run({
        agent: agent(),
        sandbox: provider,
        prompt: "Finish the task.",
        logging: logging(),
      });
    } finally {
      await worktree.close();
    }
    expect(strayMounts(recorded)).toStrictEqual([]);
  });

  it("createWorktree()'s createSandbox() mounts no stray .git", async () => {
    const { provider, recorded } = recordingProvider();
    const worktree = await createWorktree({
      branchStrategy: { type: "branch", branch: "w" },
      cwd: linked,
    });
    try {
      const sandbox = await worktree.createSandbox({ sandbox: provider });
      await sandbox.close();
    } finally {
      await worktree.close();
    }
    expect(strayMounts(recorded)).toStrictEqual([]);
  });
});
