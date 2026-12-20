import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorktree } from "@ai-hero/sandcastle";

// copyToWorktree copies host paths into a new worktree on the host, so it
// must work on every host OS, Windows included, where there is no `cp`
// (#876).
//
// The GitHub Windows runner has Git for Windows' `usr\bin` (with its `cp`)
// on PATH, which a plain Windows install doesn't. So on Windows these tests
// drop every PATH entry holding a `cp` and run as such a host would; git
// stays reachable through Git's `cmd` directory.
const isWindows = process.platform === "win32";

/** PATH without the directories that hold a `cp`. */
const pathWithoutCp = (pathValue: string): string =>
  pathValue
    .split(path.delimiter)
    .filter(
      (dir) =>
        !existsSync(path.join(dir, "cp.exe")) &&
        !existsSync(path.join(dir, "cp")),
    )
    .join(path.delimiter);

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const write = (file: string, content: string): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
};

describe("createWorktree() with copyToWorktree", () => {
  let repo = "";
  const hostPath = process.env.PATH;

  beforeEach(() => {
    if (isWindows) {
      process.env.PATH = pathWithoutCp(hostPath ?? "");
    }
    repo = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "e2e-copy-to-worktree-")),
    );
    git(repo, "init", "-b", "main");
    write(
      path.join(repo, ".gitignore"),
      "node_modules/\n.env\nconfig/*.local\n",
    );
    write(path.join(repo, "config", "tracked.json"), "{}\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "init");
    // Ignored host files the worktree doesn't get from git.
    write(
      path.join(repo, "node_modules", "pkg", "package.json"),
      '{ "name": "pkg" }\n',
    );
    write(
      path.join(repo, "node_modules", "pkg", "lib", "index.js"),
      "module.exports = 1;\n",
    );
    write(path.join(repo, "node_modules", ".bin", "pkg"), "#!/bin/sh\n");
    write(path.join(repo, ".env"), "SECRET=1\n");
    write(path.join(repo, "config", "dev.local"), "local\n");
  }, 30_000);

  afterEach(() => {
    if (hostPath !== undefined) {
      process.env.PATH = hostPath;
    }
    rmSync(repo, { recursive: true, force: true });
  });

  // Fails, rather than letting the next test pass vacuously, if a `cp` is
  // still reachable.
  it.runIf(isWindows)(
    "runs with no cp on PATH, as on a plain Windows install",
    () => {
      expect(() => execFileSync("where", ["cp"], { stdio: "ignore" })).toThrow(
        /Command failed/u,
      );
    },
  );

  it("copies a directory tree and single files, merges into existing directories, and skips missing paths", async () => {
    const worktree = await createWorktree({
      branchStrategy: { type: "branch", branch: "feature-x" },
      cwd: repo,
      copyToWorktree: [
        "node_modules",
        ".env",
        "config",
        "config/dev.local",
        "does-not-exist",
      ],
    });
    const inWorktree = (...parts: string[]): string =>
      readFileSync(path.join(worktree.worktreePath, ...parts), "utf8");

    expect(inWorktree("node_modules", "pkg", "package.json")).toBe(
      '{ "name": "pkg" }\n',
    );
    expect(inWorktree("node_modules", "pkg", "lib", "index.js")).toBe(
      "module.exports = 1;\n",
    );
    expect(inWorktree("node_modules", ".bin", "pkg")).toBe("#!/bin/sh\n");
    expect(inWorktree(".env")).toBe("SECRET=1\n");
    // config/ exists in the worktree already (it is tracked): merged into,
    // not nested as config/config.
    // (trimmed: git may check it out with CRLF on Windows.)
    expect(inWorktree("config", "tracked.json").trim()).toBe("{}");
    expect(inWorktree("config", "dev.local")).toBe("local\n");
    expect(
      existsSync(path.join(worktree.worktreePath, "config", "config")),
    ).toBe(false);

    await worktree.close();
  }, 30_000);
});
