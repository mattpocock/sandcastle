import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, it } from "vitest";
import { setUpNodeFakeEngine } from "./helpers/nodeFakeEngine.js";
import type { NodeFakeEngine } from "./helpers/nodeFakeEngine.js";
import { startContainerHolder } from "./local/helpers/containerHolder.js";
import type { Holder, HeldSandbox } from "./local/helpers/containerHolder.js";

// docker() and podman() start a watcher on the host before `<engine> run`,
// which removes the container when the process that started it dies, even
// by SIGKILL: `sh` on POSIX, Node on Windows. No real engine runs here
// (tests/local/ has the real-engine check): a fake `docker`/`podman` on PATH
// that runs everywhere (tests/helpers/nodeFakeEngine.ts). The sandbox lives
// in a separate holder process (tests/local/helpers/holdContainerSandbox.ts),
// so it can be killed.

const IMAGE = "sandcastle-host-death-test";

/** Long enough that a removal the watcher still had to run would show. */
const SETTLE_MS = 1500;

describe.each([
  { engine: "docker", removal: "rm -f" },
  { engine: "podman", removal: "rm -f --time 0" },
] as const)("$engine()", ({ engine, removal }) => {
  /** A fake engine and a holder on it, both gone when the test ends. */
  const hold = (
    onTestFinished: (fn: () => void) => void,
    afterReady: HeldSandbox["afterReady"],
    slowRunMs?: number,
  ): { world: NodeFakeEngine; holder: Holder } => {
    const world = setUpNodeFakeEngine(engine, "e2e-host-death-", {
      slowRunMs,
    });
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
    const { world, holder } = hold(onTestFinished, "hold", 2000);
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
    // The exit hook's removal, then the watcher's.
    await expect
      .poll(() => world.log().filter((line) => line.startsWith("rm ")), {
        timeout: 10_000,
      })
      .toStrictEqual([`${removal} ${name}`, `${removal} ${name}`]);
  }, 30_000);
});
