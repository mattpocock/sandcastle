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
  run,
} from "@ai-hero/sandcastle";

// #1897: Windows paths are case-insensitive, but git writes a worktree's
// `gitdir:` pointer with its own spelling (an uppercase drive letter, the
// folders' on-disk case). A cwd spelled differently (`c:\repo`, as VS Code's
// terminal gives) must still get the parent `.git` mounted at
// `/.sandcastle-parent-git`, not at its Windows path, which Docker rejects
// ("too many colons"). Windows only: elsewhere paths are case-sensitive.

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

const spellings = {
  "a lowercase drive letter": (p: string) =>
    p.charAt(0).toLowerCase() + p.slice(1),
  "an all-uppercase path": (p: string) => p.toUpperCase(),
};

describe.runIf(process.platform === "win32")(
  "a sandbox from a cwd spelled in another case on Windows",
  () => {
    let root = "";
    let repo = "";

    beforeEach(() => {
      root = realpathSync.native(
        mkdtempSync(path.join(tmpdir(), "e2e-path-case-")),
      );
      repo = path.join(root, "repo");
      execFileSync("git", ["init", "-b", "main", repo], { stdio: "ignore" });
      const git = (...args: string[]): void => {
        execFileSync("git", args, { cwd: repo, stdio: "ignore" });
      };
      writeFileSync(path.join(repo, "a.txt"), "a");
      git("add", ".");
      git("commit", "-m", "init");
    });

    afterEach(() => {
      rmSync(root, { recursive: true, force: true });
    });

    /** Every mount whose sandbox path is still a Windows path. */
    const windowsTargets = (recorded: readonly Mount[][]) => {
      expect(recorded).toHaveLength(1);
      return (recorded[0] ?? [])
        .filter((m) => isWindowsPath(m.sandboxPath))
        .map((m) => `${m.hostPath} -> ${m.sandboxPath}`);
    };

    /** The sandbox path the repo's `.git` dir is mounted at. */
    const parentGitTarget = (recorded: readonly Mount[][]) =>
      (recorded[0] ?? []).find(
        (m) =>
          m.hostPath.replaceAll("\\", "/").toLowerCase() ===
          path.join(repo, ".git").replaceAll("\\", "/").toLowerCase(),
      )?.sandboxPath;

    it.each(Object.entries(spellings))(
      "createSandbox() mounts the parent .git from %s",
      async (_name, spell) => {
        const { provider, recorded } = recordingProvider();
        const sandbox = await createSandbox({
          branch: "w",
          cwd: spell(repo),
          sandbox: provider,
        });
        await sandbox.close();
        expect(windowsTargets(recorded)).toStrictEqual([]);
        expect(parentGitTarget(recorded)).toBe("/.sandcastle-parent-git");
      },
    );

    it.each(Object.entries(spellings))(
      "run() mounts the parent .git from %s",
      async (_name, spell) => {
        const { provider, recorded } = recordingProvider();
        await run({
          agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
          sandbox: provider,
          cwd: spell(repo),
          prompt: "Finish the task.",
          branchStrategy: { type: "branch", branch: "w" },
          logging: { type: "file", path: path.join(root, "run.log") },
        });
        expect(windowsTargets(recorded)).toStrictEqual([]);
        expect(parentGitTarget(recorded)).toBe("/.sandcastle-parent-git");
      },
    );
  },
);
