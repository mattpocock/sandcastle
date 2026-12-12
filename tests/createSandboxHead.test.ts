import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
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
import type {
  BindMountCreateOptions,
  BindMountSandboxHandle,
  ExecResult,
  SandboxHooks,
} from "@ai-hero/sandcastle";
import {
  createBindMountSandboxProvider,
  createIsolatedSandboxProvider,
  createSandbox,
  pi,
  run,
} from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";
import { spawnHeadSandboxHolder } from "./helpers/sandboxHolder.js";

// #1600: createSandbox({ branchStrategy: { type: "head" } }) runs a long-lived
// sandbox on `cwd` itself. The checkout is the user's, so nothing Sandcastle
// does may create a worktree or branch, or remove or reset `cwd`.

const HEAD = { type: "head" } as const;

const git = (cwd: string, ...args: string[]): string => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
};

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

/** pi's last line when a turn finished cleanly. */
const PI_DONE = JSON.stringify({
  type: "agent_end",
  messages: [{ role: "assistant", content: [], stopReason: "stop" }],
});

/**
 * A bind-mount sandbox that runs its commands on the host, in the directory it
 * was asked to mount. Each `pi` call commits one file, `turn-<n>.txt`.
 */
const hostBindMount = () => {
  const created: BindMountCreateOptions[] = [];
  const counts = { closes: 0, turns: 0 };
  const provider = createBindMountSandboxProvider({
    name: "host-bind-mount",
    create: async (options): Promise<BindMountSandboxHandle> => {
      created.push(options);
      return {
        worktreePath: options.worktreePath,
        exec: async (command, execOptions) => {
          const cwd = execOptions?.cwd ?? options.worktreePath;
          if (!command.startsWith("pi ")) {
            return sh(command, cwd);
          }
          counts.turns++;
          const name = `turn-${String(counts.turns)}.txt`;
          writeFileSync(path.join(cwd, name), "work\n");
          git(cwd, "add", name);
          git(cwd, "commit", "-q", "-m", name);
          execOptions?.onLine?.(PI_DONE);
          return { stdout: PI_DONE, stderr: "", exitCode: 0 };
        },
        copyFileIn: async () => {},
        copyFileOut: async () => {},
        close: async () => {
          counts.closes++;
        },
      };
    },
  });
  return { provider, created, counts };
};

const agent = pi("anthropic/claude-haiku-5-5", { captureSessions: false });

let root = "";
let main = "";
/** A linked worktree of `main`, on its own branch: the user's checkout. */
let linked = "";

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "e2e-head-")));
  main = path.join(root, "main");
  linked = path.join(root, "linked");
  mkdirSync(main);
  git(main, "init", "-b", "main");
  writeFileSync(path.join(main, ".gitignore"), ".sandcastle/\n");
  writeFileSync(path.join(main, "a.txt"), "a\n");
  git(main, "add", ".");
  git(main, "commit", "-m", "init");
  git(main, "worktree", "add", "-q", "-b", "feature", linked);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const logging = () =>
  ({ type: "file", path: path.join(root, "run.log") }) as const;

/** The repo's worktrees and branches, which head must leave as they were. */
const worktreesAndBranches = () => ({
  worktrees: git(main, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree ")),
  branches: git(main, "branch", "--format=%(refname:short)").split("\n"),
  sandcastleWorktrees: [main, linked].filter((repo) =>
    existsSync(path.join(repo, ".sandcastle", "worktrees")),
  ),
});

/** Each mount's path in the sandbox, and whether it is read-only. */
const sandboxPaths = (options: BindMountCreateOptions | undefined) =>
  options?.mounts.map((m) => [m.sandboxPath, m.readonly === true]);

/** The mounted host paths outside `root` that still exist: on Windows, a temp file Sandcastle wrote. */
const mountsOutsideRoot = (options: BindMountCreateOptions | undefined) =>
  options?.mounts
    .map((m) => path.resolve(m.hostPath))
    .filter((p) => !p.startsWith(root) && existsSync(p));

describe("createSandbox() under head", () => {
  it("commits to the linked worktree it is given, and leaves it there on close", async () => {
    const before = worktreesAndBranches();
    const base = git(linked, "rev-parse", "HEAD");
    const { provider, created, counts } = hostBindMount();

    const sandbox = await createSandbox({
      branchStrategy: HEAD,
      sandbox: provider,
      cwd: linked,
    });
    expect(sandbox.branch).toBe("feature");
    expect(sandbox.worktreePath).toBe(linked);

    const first = await sandbox.run({
      agent,
      prompt: "go",
      logging: logging(),
    });
    const listing = await sandbox.exec("ls turn-1.txt");
    expect(listing.stdout.trim()).toBe("turn-1.txt");
    const second = await sandbox.run({
      agent,
      prompt: "go",
      logging: logging(),
    });

    const shas = git(linked, "rev-list", "--reverse", `${base}..feature`);
    expect(
      [...first.commits, ...second.commits].map((c) => c.sha),
    ).toStrictEqual(shas.split("\n"));
    expect(first.commits).toHaveLength(1);
    expect(second.commits).toHaveLength(1);
    expect(worktreesAndBranches()).toStrictEqual(before);
    expect(git(main, "rev-parse", "main")).toBe(base);

    // Clean, so a worktree of Sandcastle's own would be removed here.
    expect(git(linked, "status", "--porcelain")).toBe("");
    const closed = await sandbox.close();

    expect(closed.preservedWorktreePath).toBeUndefined();
    expect(created).toHaveLength(1);
    expect(counts.closes).toBe(1);
    expect(existsSync(path.join(linked, "turn-2.txt"))).toBe(true);
    expect(git(linked, "branch", "--show-current")).toBe("feature");
    expect(worktreesAndBranches()).toStrictEqual(before);

    await sandbox.close();
    expect(counts.closes).toBe(1);
  }, 30_000);

  it("leaves uncommitted work in a main checkout as it was", async () => {
    writeFileSync(path.join(main, "a.txt"), "edited\n");
    writeFileSync(path.join(main, "untracked.txt"), "mine\n");
    const status = git(main, "status", "--porcelain");
    const { provider } = hostBindMount();

    const sandbox = await createSandbox({
      branchStrategy: HEAD,
      sandbox: provider,
      cwd: main,
    });
    expect(sandbox.branch).toBe("main");
    const closed = await sandbox.close();

    expect(closed.preservedWorktreePath).toBeUndefined();
    expect(readFileSync(path.join(main, "a.txt"), "utf8")).toBe("edited\n");
    expect(git(main, "status", "--porcelain")).toBe(status);
  }, 30_000);

  it("follows cwd when it switches branches between runs", async () => {
    const { provider } = hostBindMount();
    await using sandbox = await createSandbox({
      branchStrategy: HEAD,
      sandbox: provider,
      cwd: linked,
    });
    await sandbox.exec("git checkout -q -b other");

    const result = await sandbox.run({
      agent,
      prompt: "go",
      logging: logging(),
    });

    expect(result.commits.map((c) => c.sha)).toStrictEqual([
      git(linked, "rev-parse", "other"),
    ]);
  }, 30_000);

  it("gives the sandbox the same mounts as a head-mode run()", async () => {
    const viaRun = hostBindMount();
    await run({
      agent,
      sandbox: viaRun.provider,
      branchStrategy: HEAD,
      cwd: linked,
      prompt: "go",
      logging: logging(),
    });
    const viaCreate = hostBindMount();
    const sandbox = await createSandbox({
      branchStrategy: HEAD,
      sandbox: viaCreate.provider,
      cwd: linked,
    });
    await sandbox.close();

    expect(sandboxPaths(viaCreate.created[0])).toStrictEqual(
      sandboxPaths(viaRun.created[0]),
    );
    expect(viaCreate.created[0]?.worktreePath).toBe(
      viaRun.created[0]?.worktreePath,
    );
    const leftBehind = mountsOutsideRoot(viaCreate.created[0]);
    expect(leftBehind).toStrictEqual([]);
  }, 30_000);

  it("runs its host hooks in cwd", async () => {
    const { provider } = hostBindMount();
    const sandbox = await createSandbox({
      branchStrategy: HEAD,
      sandbox: provider,
      cwd: linked,
      hooks: {
        host: {
          onWorktreeReady: [{ command: "echo hi > worktree-ready.txt" }],
          onSandboxReady: [{ command: "echo hi > sandbox-ready.txt" }],
        },
      },
    });
    await sandbox.close();

    expect(existsSync(path.join(linked, "worktree-ready.txt"))).toBe(true);
    expect(existsSync(path.join(linked, "sandbox-ready.txt"))).toBe(true);
  }, 30_000);

  it("runs noSandbox() in cwd", async () => {
    const before = worktreesAndBranches();
    const sandbox = await createSandbox({
      branchStrategy: HEAD,
      sandbox: noSandbox(),
      cwd: linked,
    });
    await sandbox.exec("echo hi > made.txt");
    await sandbox.close();

    expect(existsSync(path.join(linked, "made.txt"))).toBe(true);
    expect(worktreesAndBranches()).toStrictEqual(before);
  }, 30_000);
});

describe("createSandbox() under head, when setup fails", () => {
  const failing: { name: string; hooks: SandboxHooks; closes: number }[] = [
    {
      name: "host.onWorktreeReady",
      hooks: { host: { onWorktreeReady: [{ command: "exit 7" }] } },
      closes: 0,
    },
    {
      name: "host.onSandboxReady",
      hooks: { host: { onSandboxReady: [{ command: "exit 7" }] } },
      closes: 1,
    },
    {
      name: "sandbox.onSandboxReady",
      hooks: { sandbox: { onSandboxReady: [{ command: "exit 7" }] } },
      closes: 1,
    },
  ];

  it.each(failing)(
    "keeps cwd after a failing $name hook, and closes what started",
    async ({ hooks, closes }) => {
      const before = worktreesAndBranches();
      const { provider, counts } = hostBindMount();

      await expect(
        createSandbox({
          branchStrategy: HEAD,
          sandbox: provider,
          cwd: linked,
          hooks,
        }),
      ).rejects.toThrow("exit 7");

      expect(counts.closes).toBe(closes);
      expect(git(linked, "status", "--porcelain")).toBe("");
      expect(worktreesAndBranches()).toStrictEqual(before);
    },
    30_000,
  );

  it("keeps cwd when the provider can't start", async () => {
    const before = worktreesAndBranches();
    const provider = createBindMountSandboxProvider({
      name: "no-start",
      create: async () => {
        throw new Error("no such image");
      },
    });

    await expect(
      createSandbox({ branchStrategy: HEAD, sandbox: provider, cwd: linked }),
    ).rejects.toThrow("no such image");

    expect(git(linked, "status", "--porcelain")).toBe("");
    expect(worktreesAndBranches()).toStrictEqual(before);
  }, 30_000);
});

describe("createSandbox() under head rejects", () => {
  it("an isolated provider, before starting it", async () => {
    let creates = 0;
    const isolated = createIsolatedSandboxProvider({
      name: "isolated",
      create: async () => {
        creates++;
        throw new Error("started");
      },
    });

    await expect(
      // @ts-expect-error -- an isolated sandbox can't write to cwd.
      createSandbox({
        branchStrategy: HEAD,
        sandbox: isolated,
        cwd: linked,
      }),
    ).rejects.toThrow(
      "head branch strategy is not supported with isolated providers",
    );
    expect(creates).toBe(0);
  });

  it("branch, baseBranch and copyToWorktree, before starting the sandbox", async () => {
    const { provider, created } = hostBindMount();
    const sandbox = provider;

    await expect(
      // @ts-expect-error -- head commits to the branch cwd has checked out.
      createSandbox({ branchStrategy: HEAD, sandbox, cwd: main, branch: "x" }),
    ).rejects.toThrow("branch and baseBranch are not supported with head");
    await expect(
      // @ts-expect-error -- head creates no branch.
      createSandbox({
        branchStrategy: HEAD,
        sandbox,
        cwd: main,
        baseBranch: "x",
      }),
    ).rejects.toThrow("branch and baseBranch are not supported with head");
    await expect(
      // @ts-expect-error -- head has no worktree to copy into.
      createSandbox({
        branchStrategy: HEAD,
        sandbox,
        cwd: main,
        copyToWorktree: ["x"],
      }),
    ).rejects.toThrow("copyToWorktree is not supported with head");

    expect(created).toHaveLength(0);
    expect(worktreesAndBranches().branches).toStrictEqual(["feature", "main"]);
  });
});

// A separate process holds a docker() sandbox on a fake engine, a POSIX shell
// script, so these don't run on Windows.
describe.skipIf(process.platform === "win32")(
  "createSandbox() under head, interrupted",
  () => {
    let world: FakeEngineWorld;

    beforeEach(() => {
      world = setUpFakeEngine("docker", "e2e-head-signal-");
    });

    afterEach(() => {
      world.cleanup();
    });

    it.each(["SIGINT", "SIGTERM"] as const)(
      "removes the container on %s, and leaves cwd alone",
      async (signal) => {
        const holder = await spawnHeadSandboxHolder("docker()", linked, "30");
        let output = "";
        holder.stderr?.on("data", (chunk: string) => {
          output += chunk;
        });

        holder.kill(signal);
        await once(holder, "close");

        await expect
          .poll(() => world.finishedRms(), { timeout: 10_000 })
          .toContainEqual(expect.stringMatching(/^rm -f .*sandcastle-/u));
        expect(git(linked, "branch", "--show-current")).toBe("feature");
        expect(git(linked, "status", "--porcelain")).toBe("");
        // Advice to remove the worktree would be advice to delete the checkout.
        expect(output).not.toContain("worktree");
      },
      40_000,
    );
  },
);
