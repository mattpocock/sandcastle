import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";
import { spawnSandboxHolder } from "./helpers/sandboxHolder.js";

// Ctrl+C in a host process holding a docker() or podman() sandbox removes the
// container, even when `<engine> rm` is slow: under load, a hook's exec
// session can take many seconds to shut down, and a removal cut short leaves
// the container behind. A separate Node process holds the sandbox on a fake
// engine (tests/helpers/fakeEngine.ts) whose first `rm` takes longer than
// podman()'s 5 s wait. The fake is a POSIX shell script, so these don't run on
// Windows.

/** Longer than the 5 s podman() waits for `podman rm` before giving up. */
const SLOW_RM_SECONDS = 8;

describe
  .skipIf(process.platform === "win32")
  .each(["docker", "podman"] as const)("%s() teardown on SIGINT", (engine) => {
  let world: FakeEngineWorld;

  beforeEach(() => {
    world = setUpFakeEngine(engine, "e2e-signal-teardown-", {
      slowFirstRmSeconds: SLOW_RM_SECONDS,
    });
  });

  afterEach(() => {
    world.cleanup();
  });

  it("removes the container when `rm` is slow", async () => {
    const holder = await spawnSandboxHolder(`${engine}()`, world.repo, "30");

    holder.kill("SIGINT");
    await once(holder, "exit");

    await expect
      .poll(() => world.finishedRms(), {
        timeout: (SLOW_RM_SECONDS + 4) * 1000,
        interval: 200,
      })
      .toContainEqual(expect.stringMatching(/^rm -f .*sandcastle-/u));
  }, 40_000);
});
