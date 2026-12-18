import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorktree } from "@ai-hero/sandcastle";
import { keptWorktree } from "./helpers/keptWorktree.js";

// Issue #1876. A reused worktree is refreshed with `git fetch origin
// <branch>`, and a failed refresh never breaks the run (ADR 0003). An origin
// that accepts the connection and then says nothing (a dropped VPN, a
// stalled proxy) makes the fetch hang rather than fail. That hang must count
// as a failed fetch: git is stopped, and the worktree is reused as it is.

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    "git",
    ["-c", "maintenance.auto=false", "-c", "gc.auto=0", ...args],
    { cwd, encoding: "utf8" },
  ).trim();

describe("createWorktree() reusing a worktree whose origin never answers", () => {
  let repo = "";
  let server: net.Server | undefined;
  const sockets = new Set<net.Socket>();
  let connections = 0;

  beforeEach(async () => {
    repo = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-reuse-stalled-")),
    );
    git(repo, "init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git(repo, "add", ".");
    git(
      repo,
      "-c",
      "user.name=T",
      "-c",
      "user.email=t@example.com",
      "commit",
      "-m",
      "init",
    );
    // Accepts every connection and never sends a byte.
    connections = 0;
    server = net.createServer((socket) => {
      connections += 1;
      sockets.add(socket);
      socket.on("close", () => {
        sockets.delete(socket);
      });
      // Read (and ignore) the request, so the socket sees git hang up.
      socket.resume();
      // On Windows a killed git resets the connection rather than closing it.
      socket.on("error", () => {
        sockets.delete(socket);
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("the stalled origin has no TCP port");
    }
    const { port } = address;
    git(repo, "remote", "add", "origin", `git://127.0.0.1:${port}/repo.git`);
  }, 30_000);

  afterEach(() => {
    vi.restoreAllMocks();
    for (const socket of sockets) {
      socket.destroy();
    }
    server?.close();
    rmSync(repo, { recursive: true, force: true });
  });

  it("reuses the worktree as it is, warns that it may be behind origin, and stops the fetch", async () => {
    const options = {
      branchStrategy: { type: "branch" as const, branch: "feature-x" },
      cwd: repo,
      // A short step budget keeps the test fast; the fetch's own limit sits
      // well inside it.
      timeouts: { worktreeCreationMs: 6000 },
    };
    const first = await keptWorktree(options);
    const head = git(first, "rev-parse", "HEAD");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const second = await createWorktree(options);

    expect(second.worktreePath).toBe(first);
    expect(git(second.worktreePath, "rev-parse", "HEAD")).toBe(head);
    expect(
      warn.mock.calls.map((args) => args.map(String).join(" ")),
    ).toStrictEqual([
      expect.stringMatching(
        /^Could not fetch 'feature-x' from origin, so the worktree at .* is reused as-is and may be behind origin\/feature-x: /u,
      ),
    ]);
    // The fetch did reach origin, and the stalled git was stopped, so its
    // connection closes.
    expect(connections).toBeGreaterThan(0);
    await vi.waitFor(() => {
      expect(sockets.size).toBe(0);
    }, 5000);
  }, 30_000);
});
