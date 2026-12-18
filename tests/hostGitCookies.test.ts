import { execFileSync, spawn } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorktree } from "@ai-hero/sandcastle";
import { keptWorktree } from "./helpers/keptWorktree.js";

// The git commands Sandcastle runs on the host neither send nor save the
// cookies of a cookie file that the repository's config names, however it
// names it. The user's own config still decides about cookies.

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** Git's exit code, run without blocking this process, which serves the remote. */
const gitExitCode = async (
  cwd: string,
  ...args: string[]
): Promise<number | null> =>
  new Promise((resolve) => {
    spawn("git", args, { cwd, stdio: "ignore" }).on("exit", (code) => {
      resolve(code);
    });
  });

const JAR = "127.0.0.1\tFALSE\t/\tFALSE\t0\tsecret\thost-value\n";

describe.skipIf(process.platform === "win32")(
  "host git and cookie files in repository config",
  () => {
    let work = "";
    let repo = "";
    let jar = "";
    let server: Server | undefined;
    let cookiesSeen: string[] = [];
    let remote = "";

    beforeEach(async () => {
      work = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-cookies-")));
      repo = path.join(work, "repo");
      jar = path.join(work, "jar.txt");
      writeFileSync(jar, JAR);
      cookiesSeen = [];
      const listening = createServer((req, res) => {
        cookiesSeen.push(req.headers.cookie ?? "");
        res.writeHead(404, { "Set-Cookie": "planted=1; Path=/" });
        res.end();
      });
      server = listening;
      await new Promise<void>((resolve) => {
        listening.listen(0, "127.0.0.1", resolve);
      });
      const address = listening.address();
      const port = typeof address === "object" && address ? address.port : 0;
      remote = `http://127.0.0.1:${port}/`;
      git(work, "init", "-q", "-b", "main", repo);
      writeFileSync(path.join(repo, "README.md"), "# repo\n");
      git(repo, "add", ".");
      git(repo, "commit", "-q", "-m", "init");
      git(repo, "branch", "feature-x");
      git(repo, "remote", "add", "origin", `${remote}repo.git`);
    }, 30_000);

    afterEach(async () => {
      vi.restoreAllMocks();
      server?.closeAllConnections();
      await new Promise<void>((resolve) => {
        server?.close(() => {
          resolve();
        });
      });
      rmSync(work, { recursive: true, force: true });
    });

    const fetchThroughReuse = async (): Promise<void> => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      const options = {
        branchStrategy: { type: "branch", branch: "feature-x" },
        cwd: repo,
      } as const;
      // The second open reuses the worktree the first kept, and fetches to
      // refresh it.
      await keptWorktree(options);
      await createWorktree(options);
    };

    it("plain git sends the cookies a URL-scoped cookie file holds", async () => {
      git(repo, "config", `http.${remote}.cookieFile`, jar);

      // The remote has no repository, so the fetch itself fails.
      await expect(
        gitExitCode(repo, "fetch", "-q", "origin"),
      ).resolves.not.toBe(0);
      expect(cookiesSeen.join("\n")).toContain("secret=host-value");
    });

    it.each([
      { scope: "for every URL", section: (): string => "http" },
      { scope: "for the remote's URL", section: () => `http.${remote}` },
    ])(
      "sends and saves none of them when it fetches, with the file named $scope",
      async ({ section }) => {
        git(repo, "config", `${section()}.cookieFile`, jar);
        git(repo, "config", `${section()}.saveCookies`, "true");

        await fetchThroughReuse();

        expect(cookiesSeen.length).toBeGreaterThan(0);
        expect(cookiesSeen.join("\n")).not.toContain("secret");
        expect(readFileSync(jar, "utf8")).toBe(JAR);
      },
      30_000,
    );
  },
);
