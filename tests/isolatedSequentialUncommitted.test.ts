import { spawn } from "node:child_process";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecResult, IsolatedSandboxHandle } from "@ai-hero/sandcastle";
import {
  createIsolatedSandboxProvider,
  createSandbox,
  pi,
} from "@ai-hero/sandcastle";

// #926: on an isolated sandbox, two `sandbox.run()` calls that each edit the
// same file without committing. Each run's sync-out ships the sandbox's
// uncommitted changes to the host worktree. The second must land on top of
// the first, leaving the host with the second run's content.

/** pi's last line when a turn finished cleanly. */
const CLEAN_STREAM = JSON.stringify({
  type: "agent_end",
  messages: [{ role: "assistant", content: [], stopReason: "stop" }],
});

const sh = async (command: string, cwd: string): Promise<ExecResult> =>
  new Promise((resolve, reject) => {
    const proc = spawn("sh", ["-c", command], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });
  });

const git = async (args: string, cwd: string): Promise<string> => {
  const result = await sh(`git ${args}`, cwd);
  if (result.exitCode !== 0) {
    throw new Error(`git ${args} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
};

/**
 * An isolated sandbox in a temp directory. Each pi turn writes the next of
 * `contents` to README.md, and commits it only when `commit` is set.
 */
const isolatedSandbox = (contents: string[], commit = false) =>
  createIsolatedSandboxProvider({
    name: "uncommitted-edits-isolated",
    create: async (): Promise<IsolatedSandboxHandle> => {
      const root = await mkdtemp(path.join(tmpdir(), "e2e-926-"));
      const worktreePath = path.join(root, "workspace");
      await mkdir(worktreePath);
      return {
        worktreePath,
        exec: async (command, execOptions) => {
          const cwd = execOptions?.cwd ?? worktreePath;
          if (command.startsWith("pi ")) {
            await writeFile(
              path.join(cwd, "README.md"),
              contents.shift() ?? "",
            );
            if (commit) {
              await git('commit -q -am "edit README.md"', cwd);
            }
            execOptions?.onLine?.(CLEAN_STREAM);
            return { stdout: CLEAN_STREAM, stderr: "", exitCode: 0 };
          }
          return sh(command, cwd);
        },
        copyIn: async (hostPath, sandboxPath) => {
          const info = await stat(hostPath);
          if (info.isDirectory()) {
            await cp(hostPath, sandboxPath, { recursive: true });
          } else {
            await mkdir(path.dirname(sandboxPath), { recursive: true });
            await copyFile(hostPath, sandboxPath);
          }
        },
        copyFileOut: async (sandboxPath, hostPath) => {
          await mkdir(path.dirname(hostPath), { recursive: true });
          await copyFile(sandboxPath, hostPath);
        },
        close: async () => {
          await rm(root, { recursive: true, force: true });
        },
      };
    },
  });

const agent = pi("anthropic/claude-haiku-5-5", { captureSessions: false });

describe("two runs on one isolated sandbox, each editing a file without committing", () => {
  let hostDir = "";

  beforeEach(async () => {
    hostDir = await realpath(
      await mkdtemp(path.join(tmpdir(), "e2e-926-host-")),
    );
    await git("init -q -b main", hostDir);
    await git('config user.email "test@test.com"', hostDir);
    await git('config user.name "Test"', hostDir);
    await writeFile(path.join(hostDir, ".gitignore"), ".sandcastle/\n");
    await writeFile(path.join(hostDir, "README.md"), "original\n");
    await git("add .", hostDir);
    await git('commit -q -m "initial commit"', hostDir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(hostDir, { recursive: true, force: true });
  });

  // The isolated sandbox syncs in through `sh` and git bundles, which fails
  // on the Windows runner, as in syncOutPaths.test.ts.
  it.skipIf(process.platform === "win32")(
    "leaves the host worktree with the second run's content",
    async () => {
      const stderr: string[] = [];
      vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
        stderr.push(args.map(String).join(" "));
      });
      const sandbox = await createSandbox({
        cwd: hostDir,
        branch: "agent/926",
        sandbox: isolatedSandbox(["first edit\n", "second edit\n"]),
        logging: {
          type: "file",
          path: path.join(hostDir, ".sandcastle", "run.log"),
        },
      });
      try {
        await sandbox.run({
          agent,
          prompt: "edit README.md",
          maxIterations: 1,
        });
        const worktree = sandbox.worktreePath;
        await expect(
          readFile(path.join(worktree, "README.md"), "utf8"),
        ).resolves.toBe("first edit\n");

        await sandbox.run({
          agent,
          prompt: "edit README.md",
          maxIterations: 1,
        });

        expect(stderr.join("\n")).not.toContain("Patch application failed");
        await expect(
          readFile(path.join(worktree, "README.md"), "utf8"),
        ).resolves.toBe("second edit\n");
      } finally {
        await sandbox.close();
      }
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "when each run commits its edit, the branch has both commits and the second run's content",
    async () => {
      const stderr: string[] = [];
      vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
        stderr.push(args.map(String).join(" "));
      });
      const sandbox = await createSandbox({
        cwd: hostDir,
        branch: "agent/926",
        sandbox: isolatedSandbox(["first edit\n", "second edit\n"], true),
        logging: {
          type: "file",
          path: path.join(hostDir, ".sandcastle", "run.log"),
        },
      });
      try {
        await sandbox.run({
          agent,
          prompt: "edit README.md",
          maxIterations: 1,
        });
        await sandbox.run({
          agent,
          prompt: "edit README.md",
          maxIterations: 1,
        });

        const worktree = sandbox.worktreePath;
        expect(stderr.join("\n")).not.toContain("Patch application failed");
        await expect(
          git("log --format=%s main..agent/926", hostDir),
        ).resolves.toBe("edit README.md\nedit README.md");
        await expect(git("status --porcelain", worktree)).resolves.toBe("");
        await expect(
          readFile(path.join(worktree, "README.md"), "utf8"),
        ).resolves.toBe("second edit\n");
      } finally {
        await sandbox.close();
      }
    },
    30_000,
  );
});
