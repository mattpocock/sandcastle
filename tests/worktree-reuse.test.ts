import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Server, Socket } from "node:net";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorktree } from "@ai-hero/sandcastle";

// How createWorktree() treats the worktrees git already knows about: reuse
// Sandcastle's own, refuse a branch checked out elsewhere, and prune stray
// directories without touching live worktrees. git reports worktree paths with
// forward slashes even on Windows, where node:path joins with backslashes; the
// windows CI job runs these tests, so there they also pin that both spellings
// of a path are treated as the same path.

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const portOf = (server: Server): number => {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP listener");
  }
  return address.port;
};

describe("createWorktree() and existing worktrees", () => {
  let repo = "";
  let worktreesDir = "";

  beforeEach(() => {
    repo = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-worktree-")),
    );
    worktreesDir = path.join(repo, ".sandcastle", "worktrees");
    git(repo, "init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "init");
  }, 30_000);

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it("reuses the worktree it made for a branch", async () => {
    const first = await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-x" },
      cwd: repo,
    });

    const second = await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-x" },
      cwd: repo,
    });

    expect(second.worktreePath).toBe(first.worktreePath);
    expect(path.dirname(second.worktreePath)).toBe(worktreesDir);
  }, 30_000);

  it("reuses its worktree when it has a detached HEAD (mid-rebase)", async () => {
    const first = await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-x" },
      cwd: repo,
    });
    git(first.worktreePath, "checkout", "--detach");

    const second = await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-x" },
      cwd: repo,
    });

    expect(second.worktreePath).toBe(first.worktreePath);
  }, 30_000);

  it("refuses a branch whose worktree folder another branch already has", async () => {
    // "feature/x" and "feature-x" both map to the folder "feature-x".
    await createWorktree({
      branchStrategy: { type: "branch", branch: "feature/x" },
      cwd: repo,
    });

    await expect(
      createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
      }),
    ).rejects.toThrow(
      /Branch 'feature-x' needs the worktree at '.*feature-x', but branch 'feature\/x' is checked out there\./u,
    );
    expect(git(repo, "branch", "--list", "feature-x")).toBe("");
  }, 30_000);

  it("refuses a branch checked out outside .sandcastle/worktrees/", async () => {
    await expect(
      createWorktree({
        branchStrategy: { type: "branch", branch: "main" },
        cwd: repo,
      }),
    ).rejects.toThrow("Branch 'main' is already checked out in worktree at");
  }, 30_000);

  it("keeps a live worktree when it prunes stray directories", async () => {
    const live = await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-x" },
      cwd: repo,
    });
    const stray = path.join(worktreesDir, "left-behind");
    mkdirSync(stray);

    await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-y" },
      cwd: repo,
    });

    expect(existsSync(stray)).toBe(false);
    expect(existsSync(path.join(live.worktreePath, "README.md"))).toBe(true);
  }, 30_000);
});

// A reused worktree is fast-forwarded from origin. When that can't happen,
// what Sandcastle prints must say why: a branch that was never pushed is
// routine, but a fetch that fails (network, authentication, a bad remote) or
// a branch that has diverged leaves the run building on a base that may be
// behind origin, and git's own error is the only clue to which it was.
describe("createWorktree() refreshing a reused worktree from origin", () => {
  let repo = "";
  let origin = "";

  beforeEach(() => {
    repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), "e2e-reuse-")));
    origin = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-reuse-origin-")),
    );
    git(origin, "init", "--bare", "-b", "main");
    git(repo, "init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "init");
    git(repo, "remote", "add", "origin", origin);
    git(repo, "push", "-u", "origin", "main");
  }, 30_000);

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(repo, { recursive: true, force: true });
    rmSync(origin, { recursive: true, force: true });
  });

  const reuse = async () => {
    const first = await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-x" },
      cwd: repo,
    });
    return first.worktreePath;
  };

  /** Everything Sandcastle printed through `console[method]`, one string per call. */
  const printed = (spy: { mock: { calls: unknown[][] } }): string[] =>
    spy.mock.calls.map((args) => args.map(String).join(" "));

  it("warns with git's error, and no credentials, when origin can't be fetched", async () => {
    const worktreePath = await reuse();
    // Nothing listens on port 1: the fetch fails as an unreachable host would.
    git(
      repo,
      "remote",
      "set-url",
      "origin",
      "https://user:SECRET@127.0.0.1:1/repo.git",
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const second = await reuse();

    expect(second).toBe(worktreePath);
    const warnings = printed(warn);
    expect(warnings).toStrictEqual([
      expect.stringMatching(
        /^Could not fetch 'feature-x' from origin, so the worktree at .* is reused as-is and may be behind origin\/feature-x: fatal: unable to access 'https:\/\/127\.0\.0\.1:1\/repo\.git\/'/u,
      ),
    ]);
    expect([...warnings, ...printed(log)].join("\n")).not.toContain("SECRET");
  }, 30_000);

  it("stops a stalled fetch and reuses the worktree before creation times out", async () => {
    const worktreePath = await reuse();
    const head = git(worktreePath, "rev-parse", "HEAD");
    // Accept git's connection but never answer. A timeout that just stops
    // waiting for git would leave the socket open.
    const connections: Socket[] = [];
    const server = createServer((socket) => {
      connections.push(socket);
      // A terminated git client can reset its connection instead of sending FIN.
      socket.on("error", () => {
        socket.destroy();
      });
      socket.resume();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      git(
        repo,
        "remote",
        "set-url",
        "origin",
        `git://127.0.0.1:${portOf(server)}/repo.git`,
      );
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      const second = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
        timeouts: { worktreeCreationMs: 5000 },
      });

      expect(second.worktreePath).toBe(worktreePath);
      expect(git(worktreePath, "rev-parse", "HEAD")).toBe(head);
      expect(printed(warn)).toStrictEqual([
        expect.stringMatching(
          /^Could not fetch 'feature-x' from origin, .*may be behind origin\/feature-x: .*timed out/u,
        ),
      ]);
      expect(connections).toHaveLength(1);
      await vi.waitFor(() => {
        expect(connections[0]?.destroyed).toBe(true);
      });
    } finally {
      for (const socket of connections) socket.destroy();
      server.close();
    }
  }, 30_000);

  it("logs, without a warning, that a branch never pushed is not on origin yet", async () => {
    const worktreePath = await reuse();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const second = await reuse();

    expect(second).toBe(worktreePath);
    expect(printed(log)).toContainEqual(
      expect.stringMatching(
        /^Branch 'feature-x' is not on origin yet \(reusing worktree at .* as-is\)$/u,
      ),
    );
    expect(warn).not.toHaveBeenCalled();
  }, 30_000);

  it("logs, without a warning, that a repo with no origin has nothing to refresh from", async () => {
    git(repo, "remote", "remove", "origin");
    const worktreePath = await reuse();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const second = await reuse();

    expect(second).toBe(worktreePath);
    expect(printed(log)).toContainEqual(
      expect.stringMatching(
        /^No origin to refresh from \(reusing worktree at .* as-is, branch 'feature-x'\)$/u,
      ),
    );
    expect(warn).not.toHaveBeenCalled();
  }, 30_000);

  it("warns with git's error when the branch has diverged from origin", async () => {
    const worktreePath = await reuse();
    writeFileSync(path.join(worktreePath, "local.txt"), "local\n");
    git(worktreePath, "add", ".");
    git(worktreePath, "commit", "-m", "local");
    git(worktreePath, "push", "-u", "origin", "feature-x");
    git(worktreePath, "commit", "--allow-empty", "-m", "unpushed");
    // Someone else moves origin/feature-x on: local and origin now diverge.
    const clone = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-reuse-clone-")),
    );
    git(clone, "clone", "-q", "-b", "feature-x", origin, ".");
    git(clone, "commit", "--allow-empty", "-m", "remote");
    git(clone, "push", "origin", "feature-x");
    rmSync(clone, { recursive: true, force: true });
    const unpushed = git(worktreePath, "rev-parse", "HEAD");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});

    await reuse();

    expect(printed(warn)).toStrictEqual([
      expect.stringMatching(
        /^Branch 'feature-x' has diverged from origin, so the worktree at .* is reused as-is, without origin\/feature-x's new commits: fatal: Not possible to fast-forward, aborting\.$/u,
      ),
    ]);
    expect(git(worktreePath, "rev-parse", "HEAD")).toBe(unpushed);
  }, 30_000);
});

// On Windows, cmd.exe keeps a drive letter as typed (`cd /d c:\repo` gives a
// cwd of `c:\repo`), and that case survives into the paths Sandcastle builds,
// while `git worktree list` always prints it upper case (`C:/repo/...`). A
// drive letter is case-insensitive, so both spellings must name one worktree.
describe.runIf(process.platform === "win32")(
  "createWorktree() with a lowercase drive letter in cwd",
  () => {
    let repo = "";
    let lowerRepo = "";

    beforeEach(() => {
      repo = realpathSync.native(
        mkdtempSync(path.join(tmpdir(), "e2e-worktree-drive-")),
      );
      lowerRepo = repo.replace(/^[A-Z]:/u, (drive) => drive.toLowerCase());
      git(repo, "init", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# repo\n");
      git(repo, "add", ".");
      git(repo, "commit", "-m", "init");
    }, 30_000);

    afterEach(() => {
      rmSync(repo, { recursive: true, force: true });
    });

    it("starts from a repo path whose drive letter is lowercase", () => {
      expect(lowerRepo).not.toBe(repo);
      expect(lowerRepo.toUpperCase()).toBe(repo.toUpperCase());
    });

    it("keeps a live worktree when it prunes stray directories", async () => {
      const live = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
      });

      await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-y" },
        cwd: lowerRepo,
      });

      expect(existsSync(path.join(live.worktreePath, "README.md"))).toBe(true);
    }, 30_000);

    it("reuses the worktree it made for a branch", async () => {
      const first = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
      });

      const second = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: lowerRepo,
      });

      expect(second.worktreePath).toBe(first.worktreePath);
      expect(existsSync(path.join(second.worktreePath, "README.md"))).toBe(
        true,
      );
    }, 30_000);

    it("reuses its worktree when it has a detached HEAD (mid-rebase)", async () => {
      const first = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
      });
      git(first.worktreePath, "checkout", "--detach");

      const second = await createWorktree({
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: lowerRepo,
      });

      expect(second.worktreePath).toBe(first.worktreePath);
      expect(existsSync(path.join(second.worktreePath, "README.md"))).toBe(
        true,
      );
    }, 30_000);
  },
);
