import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BindMountCreateOptions } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  createSandbox,
  run,
} from "@ai-hero/sandcastle";

// A bind-mount sandbox gets the host repo's .git writable, so the agent can
// commit, but the git control files are mounted again, read-only, at every
// path they are visible at inside the sandbox. The POSIX cases skip Windows,
// where a worktree's .git file is replaced by a patched copy (ADR-0006);
// the last case covers that copy.

type Mount = BindMountCreateOptions["mounts"][number];

const isWindows = process.platform === "win32";

/** A bind-mount provider that records the mounts of the sandbox it creates. */
const recordingProvider = () => {
  let recorded: readonly Mount[] = [];
  const provider = createBindMountSandboxProvider({
    name: "recording",
    create: async (options) => {
      recorded = options.mounts;
      return {
        worktreePath: options.worktreePath,
        exec: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
        copyFileIn: async () => undefined,
        copyFileOut: async () => undefined,
        close: async () => undefined,
      };
    },
  });
  return { provider, mounts: () => recorded };
};

/** A file's text, or "(missing)". */
const textOf = (p: string): string =>
  existsSync(p) ? readFileSync(p, "utf8") : "(missing)";

const readOnlyTargets = (mounts: readonly Mount[]): Set<string> =>
  new Set(mounts.filter((m) => m.readonly === true).map((m) => m.sandboxPath));

describe("bind-mount sandbox git control files", () => {
  let repo = "";

  beforeEach(() => {
    repo = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-git-ctl-")));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "a.txt"), "a");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it.skipIf(isWindows)(
    "mounts a worktree's git control files read-only",
    async () => {
      const { provider, mounts } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      const gitDir = path.join(repo, ".git");
      const workspace = mounts().find(
        (m) => m.hostPath === path.join(repo, ".sandcastle", "worktrees", "w"),
      )?.sandboxPath;
      expect(readOnlyTargets(mounts())).toStrictEqual(
        new Set([
          `${workspace}/.git`,
          path.join(gitDir, "commondir"),
          path.join(gitDir, "config"),
          path.join(gitDir, "config.worktree"),
          path.join(gitDir, "hooks"),
          path.join(gitDir, "info"),
          path.join(gitDir, "worktrees", "w", "commondir"),
          path.join(gitDir, "worktrees", "w", "config.worktree"),
          path.join(gitDir, "worktrees", "w", "gitdir"),
        ]),
      );
    },
  );

  it.skipIf(isWindows)(
    "mounts every worktree's config.worktree read-only, keeping what is in it",
    async () => {
      const other = path.join(repo, "other");
      execFileSync("git", ["worktree", "add", "-b", "other", other], {
        cwd: repo,
        stdio: "ignore",
      });
      const gitDir = path.join(repo, ".git");
      const mainConfig = path.join(gitDir, "config.worktree");
      writeFileSync(mainConfig, "[x]\n\ty = 1\n");
      const { provider, mounts } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      const otherConfig = path.join(
        gitDir,
        "worktrees",
        "other",
        "config.worktree",
      );
      expect({
        mounted: [mainConfig, otherConfig].map((p) =>
          mounts().find((m) => m.sandboxPath === p),
        ),
        contents: [mainConfig, otherConfig].map((p) => readFileSync(p, "utf8")),
      }).toStrictEqual({
        mounted: [
          { hostPath: mainConfig, sandboxPath: mainConfig, readonly: true },
          {
            hostPath: otherConfig,
            sandboxPath: otherConfig,
            readonly: true,
            optional: true,
          },
        ],
        contents: ["[x]\n\ty = 1\n", ""],
      });
    },
  );

  // #1849: another worktree can be removed while this sandbox runs, so the
  // mounts for its git files may be skipped once they are gone. This
  // worktree's own (under worktrees/w) and the worktrees dir may not.
  it.skipIf(isWindows)(
    "marks only other worktrees' git file mounts optional",
    async () => {
      const other = path.join(repo, "other");
      execFileSync("git", ["worktree", "add", "-b", "other", other], {
        cwd: repo,
        stdio: "ignore",
      });
      const { provider, mounts } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      const worktrees = path.join(repo, ".git", "worktrees");
      const optional = new Set(
        mounts()
          .filter((m) => m.optional === true)
          .map((m) => m.sandboxPath),
      );
      expect(optional).toStrictEqual(
        new Set([
          path.join(worktrees, "other"),
          path.join(worktrees, "other", "commondir"),
          path.join(worktrees, "other", "config.worktree"),
          path.join(worktrees, "other", "gitdir"),
        ]),
      );
    },
  );

  it.skipIf(isWindows)(
    "mounts every worktree's commondir and gitdir, and the repo's commondir, read-only",
    async () => {
      const other = path.join(repo, "other");
      execFileSync("git", ["worktree", "add", "-b", "other", other], {
        cwd: repo,
        stdio: "ignore",
      });
      const { provider, mounts } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      const gitDir = path.join(repo, ".git");
      const protectedPaths = [
        path.join(gitDir, "commondir"),
        path.join(gitDir, "worktrees", "other", "commondir"),
        path.join(gitDir, "worktrees", "other", "gitdir"),
      ];
      expect({
        readOnly: protectedPaths.filter((p) =>
          readOnlyTargets(mounts()).has(p),
        ),
        commondir: textOf(path.join(gitDir, "commondir")),
      }).toStrictEqual({ readOnly: protectedPaths, commondir: "./\n" });
    },
  );

  // libgit2 resolves a bare `.` in commondir against the process's cwd, so
  // a `.` written by Sandcastle 0.14.2 to 0.15.0 is rewritten as `./`.
  it.skipIf(isWindows).each([
    [".\n", "./\n"],
    [".", "./\n"],
    ["./\n", "./\n"],
    ["./.\n", "./.\n"],
  ])(
    "leaves a repo's commondir holding %j as %j, mounted read-only",
    async (before, after) => {
      const commondir = path.join(repo, ".git", "commondir");
      writeFileSync(commondir, before);
      const { provider, mounts } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      expect({
        readOnly: readOnlyTargets(mounts()).has(commondir),
        commondir: textOf(commondir),
      }).toStrictEqual({ readOnly: true, commondir: after });
    },
  );

  it.skipIf(isWindows)(
    "leaves a repo's commondir symlink and its target alone",
    async () => {
      const target = path.join(repo, "elsewhere");
      writeFileSync(target, ".\n");
      const commondir = path.join(repo, ".git", "commondir");
      symlinkSync(target, commondir);
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: recordingProvider().provider,
      });
      await sandbox.close();

      expect({
        link: lstatSync(commondir).isSymbolicLink(),
        target: textOf(target),
      }).toStrictEqual({ link: true, target: ".\n" });
    },
  );

  it.skipIf(isWindows)(
    "keeps host git working in the main checkout and a linked worktree",
    async () => {
      const other = path.join(repo, "other");
      execFileSync("git", ["worktree", "add", "-b", "other", other], {
        cwd: repo,
        stdio: "ignore",
      });
      const { provider } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      const git = (cwd: string, ...args: string[]): string =>
        execFileSync("git", args, { cwd, encoding: "utf8" });
      // What host git reports, and does, from `cwd`: adding a worktree,
      // then pruning it once its folder is gone.
      const hostGit = (cwd: string, extra: string) => {
        const view = {
          gitDir: git(cwd, "rev-parse", "--absolute-git-dir"),
          commonDir: git(
            cwd,
            "rev-parse",
            "--path-format=absolute",
            "--git-common-dir",
          ),
          status: git(cwd, "status", "--porcelain=v1", "--branch"),
          log: git(cwd, "log", "--format=%H %s"),
          worktrees: git(cwd, "worktree", "list", "--porcelain"),
        };
        const extraPath = path.join(repo, extra);
        git(cwd, "worktree", "add", "-q", "-b", extra, extraPath);
        const afterAdd = git(cwd, "worktree", "list", "--porcelain");
        rmSync(extraPath, { recursive: true, force: true });
        git(cwd, "worktree", "prune");
        const afterPrune = git(cwd, "worktree", "list", "--porcelain");
        git(cwd, "branch", "-q", "-D", extra);
        return {
          ...view,
          addListsIt: afterAdd.includes(`worktree ${extraPath}\n`),
          pruneDropsIt: !afterPrune.includes(`worktree ${extraPath}\n`),
          afterPrune: afterPrune === view.worktrees,
        };
      };

      const commondir = path.join(repo, ".git", "commondir");
      const withCommondir = [repo, other].map((cwd) => hostGit(cwd, "extra"));
      rmSync(commondir);
      const withoutCommondir = [repo, other].map((cwd) =>
        hostGit(cwd, "extra"),
      );
      expect(withCommondir).toStrictEqual(withoutCommondir);
      expect(
        withCommondir.map((r) => [r.addListsIt, r.pruneDropsIt, r.afterPrune]),
      ).toStrictEqual([
        [true, true, true],
        [true, true, true],
      ]);
    },
  );

  it.skipIf(isWindows)(
    "anchors the dirs that hold commondir, writable, ahead of it",
    async () => {
      const { provider, mounts } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      const all = mounts();
      const paths = all.map((m) => m.sandboxPath);
      const commondir = paths.findIndex((p) =>
        p.endsWith("/worktrees/w/commondir"),
      );
      expect(commondir).toBeGreaterThan(-1);
      const adminDir = path.posix.dirname(String(paths[commondir]));
      const worktreesDir = path.posix.dirname(adminDir);
      const indexOf = (sandboxPath: string): number =>
        paths.indexOf(sandboxPath);
      for (const dir of [worktreesDir, adminDir]) {
        expect(indexOf(dir)).toBeGreaterThan(-1);
        expect(indexOf(dir)).toBeLessThan(commondir);
        expect(all[indexOf(dir)]).not.toHaveProperty("readonly");
      }
      expect(indexOf(worktreesDir)).toBeLessThan(indexOf(adminDir));
    },
  );

  it.skipIf(isWindows)("binds each anchor onto its own host dir", async () => {
    const { provider, mounts } = recordingProvider();
    const sandbox = await createSandbox({
      branch: "w",
      cwd: repo,
      sandbox: provider,
    });
    await sandbox.close();

    const worktrees = path.join(repo, ".git", "worktrees");
    for (const dir of [worktrees, path.join(worktrees, "w")]) {
      expect(mounts().find((m) => m.sandboxPath === dir)).toStrictEqual({
        hostPath: dir,
        sandboxPath: dir,
      });
    }
  });

  it.skipIf(isWindows)(
    "leaves the rest of the worktree's .git writable",
    async () => {
      const { provider, mounts } = recordingProvider();
      const sandbox = await createSandbox({
        branch: "w",
        cwd: repo,
        sandbox: provider,
      });
      await sandbox.close();

      const gitDir = path.join(repo, ".git");
      expect(
        mounts().find((m) => m.hostPath === gitDir)?.readonly,
      ).toBeUndefined();
    },
  );

  it.skipIf(isWindows)(
    "mounts the .git file read-only when run from a linked worktree in head mode",
    async () => {
      const linked = path.join(repo, "linked");
      execFileSync("git", ["worktree", "add", "-b", "linked", linked], {
        cwd: repo,
        stdio: "ignore",
      });
      const { provider, mounts } = recordingProvider();
      await run({
        agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
        sandbox: provider,
        cwd: linked,
        prompt: "Finish the task.",
        branchStrategy: { type: "head" },
        logging: {
          type: "file",
          path: path.join(tmpdir(), `${path.basename(repo)}-linked.log`),
        },
      });

      const dotGit = path.join(linked, ".git");
      expect(mounts().find((m) => m.sandboxPath === dotGit)).toStrictEqual({
        hostPath: dotGit,
        sandboxPath: dotGit,
        readonly: true,
      });
    },
  );

  it.skipIf(isWindows)(
    "covers the repo's .git at every path it is visible at in head mode",
    async () => {
      const { provider, mounts } = recordingProvider();
      await run({
        agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
        sandbox: provider,
        cwd: repo,
        prompt: "Finish the task.",
        branchStrategy: { type: "head" },
        logging: {
          type: "file",
          path: path.join(tmpdir(), `${path.basename(repo)}.log`),
        },
      });

      const workspace = mounts().find((m) => m.hostPath === repo)?.sandboxPath;
      expect(readOnlyTargets(mounts())).toStrictEqual(
        new Set([
          `${workspace}/.git/commondir`,
          `${workspace}/.git/config`,
          `${workspace}/.git/config.worktree`,
          `${workspace}/.git/hooks`,
          `${workspace}/.git/info`,
          path.join(repo, ".git", "commondir"),
          path.join(repo, ".git", "config"),
          path.join(repo, ".git", "config.worktree"),
          path.join(repo, ".git", "hooks"),
          path.join(repo, ".git", "info"),
          // Not git's, but read-only too: the env the next sandbox gets.
          `${workspace}/.sandcastle/.env`,
        ]),
      );
    },
  );

  it("mounts the worktree's .git file read-only on every platform", async () => {
    const { provider, mounts } = recordingProvider();
    const sandbox = await createSandbox({
      branch: "w",
      cwd: repo,
      sandbox: provider,
    });
    await sandbox.close();

    const workspace = mounts()[0]?.sandboxPath;
    expect(
      mounts().find((m) => m.sandboxPath === `${workspace}/.git`)?.readonly,
    ).toBe(true);
  });
});
