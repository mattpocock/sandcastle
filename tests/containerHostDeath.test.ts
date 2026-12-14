import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "vitest";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { setUpNodeFakeEngine } from "./helpers/nodeFakeEngine.js";
import type { NodeFakeEngine } from "./helpers/nodeFakeEngine.js";
import { startContainerHolder } from "./local/helpers/containerHolder.js";
import type { Holder, HeldSandbox } from "./local/helpers/containerHolder.js";

// docker() and podman() start a watcher on the host before `<engine> run`,
// which removes the container when the process that started it dies, even
// if it alone is killed: `sh` on POSIX, Node on Windows. No real engine runs here
// (tests/local/ has the real-engine check): a fake `docker`/`podman` on PATH
// that runs everywhere (tests/helpers/nodeFakeEngine.ts). The sandbox lives
// in a separate holder process (tests/local/helpers/holdContainerSandbox.ts),
// so it can be killed.

const IMAGE = "sandcastle-host-death-test";

/** Creates a sandbox from a bind-mount `provider` straight, as run() would. */
const createBindMount = async (
  provider: ReturnType<typeof docker>,
  repo: string,
): Promise<unknown> => {
  if (provider.tag !== "bind-mount") {
    throw new Error(`expected a bind-mount provider, got ${provider.tag}`);
  }
  return provider.create({
    worktreePath: repo,
    hostRepoPath: repo,
    mounts: [{ hostPath: repo, sandboxPath: "/home/agent/workspace" }],
    env: {},
  });
};

/** Long enough that a removal the watcher still had to run would show. */
const SETTLE_MS = 1500;

describe.each([
  { engine: "docker", provider: docker, removal: "rm -f" },
  { engine: "podman", provider: podman, removal: "rm -f --time 0" },
] as const)("$engine()", ({ engine, provider, removal }) => {
  /** A fake engine and a holder on it, both gone when the test ends. */
  const hold = (
    onTestFinished: (fn: () => void) => void,
    afterReady: HeldSandbox["afterReady"],
    fake?: Parameters<typeof setUpNodeFakeEngine>[2],
  ): { world: NodeFakeEngine; holder: Holder } => {
    const world = setUpNodeFakeEngine(engine, "e2e-host-death-", fake);
    const holder = startContainerHolder(engine, {
      image: IMAGE,
      dir: world.repo,
      afterReady,
    });
    onTestFinished(() => {
      holder.process.kill("SIGKILL");
      world.cleanup();
    });
    return { world, holder };
  };

  it("removes the container when the host process is SIGKILLed", async ({
    expect,
    onTestFinished,
  }) => {
    const { world, holder } = hold(onTestFinished, "hold");
    const name = await holder.ready;

    holder.process.kill("SIGKILL");

    await expect
      .poll(world.log, { timeout: 10_000 })
      .toStrictEqual([`run ${name}`, "run finished", `${removal} ${name}`]);
  }, 30_000);

  // The container can appear after the host has died, as `run` outlives
  // it: the watcher waits for `run` to end, then removes.
  it("removes the container when the host is SIGKILLed while `run` is still going", async ({
    expect,
    onTestFinished,
  }) => {
    const { world, holder } = hold(onTestFinished, "hold", { slowRunMs: 2000 });
    await expect.poll(world.log, { timeout: 10_000 }).toHaveLength(1);
    const started = String(world.log()[0]);

    holder.process.kill("SIGKILL");

    await expect
      .poll(world.log, { timeout: 10_000 })
      .toStrictEqual([
        started,
        "run finished",
        `${removal} ${started.slice("run ".length)}`,
      ]);
  }, 30_000);

  it("leaves nothing to remove after close()", async ({
    expect,
    onTestFinished,
  }) => {
    const { world, holder } = hold(onTestFinished, "close");
    const exited = once(holder.process, "exit");
    const name = await holder.ready;
    await exited;
    await sleep(SETTLE_MS);

    // close()'s own removal, and no second one from the watcher.
    expect(world.log().filter((line) => line.startsWith("rm "))).toStrictEqual([
      `${removal} ${name}`,
    ]);
  }, 30_000);

  it("doesn't keep the host process alive", async ({
    expect,
    onTestFinished,
  }) => {
    const { world, holder } = hold(onTestFinished, "exit");
    const exited = once(holder.process, "exit");
    const name = await holder.ready;

    expect(await exited).toStrictEqual([0, null]);
    await expect
      .poll(world.log, { timeout: 10_000 })
      .toContain(`${removal} ${name}`);
  }, 30_000);

  it("removes the container when close()'s own removal fails", async ({
    expect,
    onTestFinished,
  }) => {
    const { world, holder } = hold(onTestFinished, "close", {
      failFirstRm: true,
    });
    const name = await holder.ready;

    // close()'s, which fails, then the watcher's.
    await expect
      .poll(() => world.log().filter((line) => line.startsWith("rm ")), {
        timeout: 10_000,
      })
      .toStrictEqual([`${removal} ${name}`, `${removal} ${name}`]);
  }, 30_000);

  it("removes the container when create() fails after `run`", async ({
    expect,
    onTestFinished,
  }) => {
    const world = setUpNodeFakeEngine(engine, "e2e-host-death-", {
      failExec: true,
    });
    // A file mounted below a dir the image lacks: create() makes the dir
    // with an `exec` once the container is up, and the fake fails it.
    const files = mkdtempSync(path.join(tmpdir(), "e2e-host-death-file-"));
    const file = path.join(files, "config.json");
    writeFileSync(file, "{}");
    onTestFinished(() => {
      world.cleanup();
      rmSync(files, { recursive: true, force: true });
    });
    const sandbox = provider({
      imageName: IMAGE,
      mounts: [
        { hostPath: file, sandboxPath: "/home/agent/.config/x/config.json" },
      ],
    });
    await expect(createBindMount(sandbox, world.repo)).rejects.toThrow(
      /parent directory/u,
    );

    const name = String(world.log()[0]).slice("run ".length);
    await expect
      .poll(world.log, { timeout: 10_000 })
      .toContain(`${removal} ${name}`);
  }, 30_000);
});
