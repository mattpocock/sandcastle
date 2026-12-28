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
  interactive,
  run,
} from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";

// #868: under the head strategy the sandbox mounts the repo itself, `.git`
// and all. Its `.git` must not be mounted a second time, at its host path:
// that is the same dir twice, and on Docker 29.4.3 it hangs Claude Code at
// startup. When the repo is a linked worktree, the main repo's `.git`, which
// its `.git` file points at by host path, is still mounted there.

type Mount = BindMountCreateOptions["mounts"][number];

const HEAD = { type: "head" } as const;
/** Where a container sandbox mounts the repo. */
const SANDBOX_REPO_DIR = "/home/agent/workspace";
const isWindows = process.platform === "win32";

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

/** `p` in the form the host's own paths take, for comparing. */
const hostForm = (p: string): string => path.normalize(p).toLowerCase();

const git = (cwd: string, ...args: string[]): void => {
  execFileSync("git", args, { cwd, stdio: "ignore" });
};

const agent = () => claudeCode("claude-opus-5-5", { captureSessions: false });

let root = "";
let main = "";
let linked = "";

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "e2e-head-git-")));
  main = path.join(root, "main");
  linked = path.join(root, "linked");
  execFileSync("git", ["init", "-b", "main", main], { stdio: "ignore" });
  writeFileSync(path.join(main, "a.txt"), "a");
  git(main, "add", ".");
  git(main, "commit", "-m", "init");
  git(main, "worktree", "add", "-b", "linked", linked);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Each way of starting a head-strategy sandbox on `cwd`. */
const starts = [
  {
    name: "run()",
    start: async (
      provider: Parameters<typeof run>[0]["sandbox"],
      cwd: string,
    ) => {
      await run({
        agent: agent(),
        sandbox: provider,
        cwd,
        prompt: "Finish the task.",
        branchStrategy: HEAD,
        logging: { type: "file", path: path.join(root, "run.log") },
      });
    },
  },
  {
    name: "createSandbox()",
    start: async (
      provider: Parameters<typeof run>[0]["sandbox"],
      cwd: string,
    ) => {
      const sandbox = await createSandbox({
        branchStrategy: HEAD,
        cwd,
        sandbox: provider,
      });
      await sandbox.close();
    },
  },
  {
    name: "interactive()",
    start: async (
      provider: Parameters<typeof run>[0]["sandbox"],
      cwd: string,
    ) => {
      await interactive({
        agent: agent(),
        sandbox: provider,
        cwd,
        prompt: "Finish the task.",
        branchStrategy: HEAD,
      });
    },
  },
] as const;

/** The mounts of the one sandbox `recorded` holds. */
const onlySandbox = (recorded: readonly Mount[][]): readonly Mount[] => {
  expect(recorded).toHaveLength(1);
  return recorded[0] ?? [];
};

/** The mounts in `mounts` of `hostPath`, other than at `exceptAt`. */
const mountsOf = (
  mounts: readonly Mount[],
  hostPath: string,
  exceptAt?: string,
): readonly Mount[] =>
  mounts.filter(
    (m) =>
      hostForm(m.hostPath) === hostForm(hostPath) && m.sandboxPath !== exceptAt,
  );

/** Where the sandbox sees the main repo's `.git` when `linked` is the repo. */
const mainGitSandboxPath = (): string =>
  isWindows ? "/.sandcastle-parent-git" : path.join(main, ".git");

describe.each(starts)("a head-strategy sandbox from $name", ({ start }) => {
  it("mounts a normal clone's .git only as part of the repo", async () => {
    const { provider, recorded } = recordingProvider();
    await start(provider, main);

    const mounts = onlySandbox(recorded);
    expect(mountsOf(mounts, main)).toMatchObject([
      { sandboxPath: SANDBOX_REPO_DIR },
    ]);
    // Only the anchor that binds `.git` onto itself in the repo mount.
    expect(
      mountsOf(mounts, path.join(main, ".git"), `${SANDBOX_REPO_DIR}/.git`),
    ).toStrictEqual([]);
    // The git control files stay read-only where the repo mount shows them.
    expect(mountsOf(mounts, path.join(main, ".git", "config"))).toStrictEqual([
      {
        hostPath: path.join(main, ".git", "config"),
        sandboxPath: `${SANDBOX_REPO_DIR}/.git/config`,
        readonly: true,
      },
    ]);
  });

  it("mounts a linked worktree's main .git, but not its own .git file again", async () => {
    const { provider, recorded } = recordingProvider();
    await start(provider, linked);

    const mounts = onlySandbox(recorded);
    expect(
      mountsOf(mounts, path.join(linked, ".git"), `${SANDBOX_REPO_DIR}/.git`),
    ).toStrictEqual([]);
    expect(mountsOf(mounts, path.join(main, ".git"))).toMatchObject([
      { sandboxPath: mainGitSandboxPath() },
    ]);
  });
});

/** The sandbox side of a `-v host:sandbox[:options]` volume. */
const targetOf = (volume: string): string => volume.split(":")[1] ?? "";

describe.skipIf(isWindows)("docker() under the head strategy", () => {
  let world: FakeEngineWorld;

  beforeEach(() => {
    world = setUpFakeEngine("docker", "e2e-head-git-docker-");
  });

  afterEach(() => {
    world.cleanup();
  });

  it("gives `docker run` no volume at the repo's host path", async () => {
    const handle = await createSandbox({
      branchStrategy: HEAD,
      cwd: world.repo,
      sandbox: docker({ imageName: "sandcastle-head-git-test" }),
    });
    await handle.close();

    const args = world.runArgs();
    const volumes = args.filter((_, i) => args[i - 1] === "-v");
    expect(volumes.some((v) => v.startsWith(`${world.repo}:`))).toBe(true);
    // Each volume's target: the part after the host path.
    const targets = volumes.map((v) => targetOf(v));
    expect(targets.filter((t) => t.startsWith(world.repo))).toStrictEqual([]);
  }, 30_000);
});
