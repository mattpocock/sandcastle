import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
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
import type { BindMountCreateOptions } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  createSandbox,
  run,
} from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";

// Sandcastle reads the host repo's .sandcastle/.env before each sandbox
// starts. Under the head strategy a bind-mount sandbox has the repo itself
// writable, so .sandcastle/.env is mounted again, read-only, and the
// .sandcastle dir is bound onto itself, so the sandbox can't write the file,
// or replace it or the dir. The rest of .sandcastle stays writable.

type Mount = BindMountCreateOptions["mounts"][number];

const HEAD = { type: "head" } as const;

/**
 * A run on `cwd` itself, under the head strategy, stopped by a failing hook
 * once the sandbox has started, before any agent runs.
 */
const runOnHead = async (
  cwd: string,
  sandbox: Parameters<typeof run>[0]["sandbox"],
): Promise<void> => {
  await run({
    agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
    sandbox,
    cwd,
    prompt: "Do the task.",
    branchStrategy: HEAD,
    hooks: { sandbox: { onSandboxReady: [{ command: "exit 1" }] } },
    logging: {
      type: "file",
      path: path.join(tmpdir(), `${path.basename(cwd)}.log`),
    },
  }).catch(() => undefined);
};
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

/** A mount's host path in the form the host's own paths take. */
const hostPathOf = (m: Mount): string => path.normalize(m.hostPath);

describe.skipIf(isWindows)("bind-mount sandbox and .sandcastle/.env", () => {
  let repo = "";

  beforeEach(() => {
    repo = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-env-mount-")));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  const envFile = (): string => path.join(repo, ".sandcastle", ".env");

  it("mounts .sandcastle/.env read-only, and binds .sandcastle onto itself, under the head strategy", async () => {
    mkdirSync(path.join(repo, ".sandcastle"));
    writeFileSync(envFile(), "KEY=value\n");
    const { provider, mounts } = recordingProvider();

    await runOnHead(repo, provider);

    const envMounts = mounts().filter((m) => hostPathOf(m) === envFile());
    const dirMounts = mounts().filter(
      (m) => hostPathOf(m) === path.join(repo, ".sandcastle"),
    );
    const repoMount = mounts().find((m) => hostPathOf(m) === repo);
    expect(envMounts).toMatchObject([
      {
        sandboxPath: `${String(repoMount?.sandboxPath)}/.sandcastle/.env`,
        readonly: true,
      },
    ]);
    expect(dirMounts).toHaveLength(1);
    expect(dirMounts[0]?.readonly).not.toBe(true);
    // The anchor comes before the file mounted inside it.
    const anchorAt = mounts().findIndex(
      (m) => hostPathOf(m) === path.join(repo, ".sandcastle"),
    );
    const fileAt = mounts().findIndex((m) => hostPathOf(m) === envFile());
    expect(anchorAt).toBeGreaterThanOrEqual(0);
    expect(anchorAt).toBeLessThan(fileAt);
  });

  it("creates an empty .sandcastle/.env, readable by its owner only, when there is none", async () => {
    const { provider, mounts } = recordingProvider();

    await runOnHead(repo, provider);

    expect(readFileSync(envFile(), "utf8")).toBe("");
    expect((lstatSync(envFile()).mode % 0o1000).toString(8)).toBe("600");
    expect(mounts().filter((m) => hostPathOf(m) === envFile())).toMatchObject([
      { readonly: true },
    ]);
  });

  it("leaves the host repo's .sandcastle alone on a worktree of its own, which doesn't mount it", async () => {
    const { provider, mounts } = recordingProvider();

    await using _sandbox = await createSandbox({
      branch: "work",
      sandbox: provider,
      cwd: repo,
    });

    expect(existsSync(envFile())).toBe(false);
    expect(mounts().some((m) => hostPathOf(m) === envFile())).toBe(false);
  });
});

describe.skipIf(isWindows).each([
  { engine: "docker", provider: docker },
  { engine: "podman", provider: podman },
] as const)("$engine() and .sandcastle/.env", ({ engine, provider }) => {
  let world: FakeEngineWorld;

  beforeEach(() => {
    world = setUpFakeEngine(engine, "e2e-env-mount-engine-");
  });

  afterEach(() => {
    world.cleanup();
  });

  it("mounts .sandcastle/.env read-only under the head strategy", async () => {
    await runOnHead(
      world.repo,
      provider({ imageName: "sandcastle-env-mount-test" }),
    );

    const envFile = path.join(world.repo, ".sandcastle", ".env");
    const volumes = world
      .runArgs()
      .filter((arg) => arg.startsWith(`${envFile}:`));
    expect(volumes).toHaveLength(1);
    expect(volumes[0]).toMatch(/:ro\b/u);
  }, 30_000);
});
