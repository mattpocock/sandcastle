import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";
import { spawnContainerHolder } from "./local/helpers/containerHolder.js";

// docker() and podman() tie a container to the host process that started it:
// its PID 1 is an init script that exits when the host's stdin pipe closes.
// No real engine runs here (tests/local/ has the real-engine checks): a fake
// `docker`/`podman` on PATH (tests/helpers/fakeEngine.ts). The fake is a
// POSIX shell script, so these don't run on Windows.

const IMAGE = "sandcastle-host-death-test";

let world: FakeEngineWorld | undefined;

afterEach(() => {
  world?.cleanup();
  world = undefined;
});

describe.skipIf(process.platform === "win32").each([
  { engine: "docker", provider: docker },
  { engine: "podman", provider: podman },
] as const)("$engine() close()", ({ engine, provider }) => {
  // The CLI exiting doesn't prove the container is gone: it may have died on
  // its own, with the container still there.
  it("removes the container with `rm -f` even once its CLI has exited", async () => {
    world = setUpFakeEngine(engine, "e2e-host-death-close-");
    const sandbox = await createSandbox({
      branch: "w",
      cwd: world.repo,
      sandbox: provider({ imageName: IMAGE }),
    });

    await sandbox.close();

    expect(world.finishedRms()).toContainEqual(
      expect.stringMatching(
        new RegExp(`^rm -f (--time 0 )?${String(sandbox.sandboxId)}$`, "u"),
      ),
    );
  }, 30_000);
});

/** Host processes whose command line has `marker`. */
const processesWith = (marker: string): string[] =>
  execFileSync("ps", ["-eo", "args="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(marker));

describe.skipIf(process.platform === "win32")(
  "docker()'s container init, run on the host",
  () => {
    // The fake runs PID 1's script itself, with the image's CMD under it, so
    // this needs only `sh`. On the host there's no PID namespace to kill the
    // CMD, so the script must take its process group down itself.
    it("exits, and takes the image's command with it, when the host process is SIGKILLed", async () => {
      const marker = `sleep 999.${String(process.pid)}`;
      world = setUpFakeEngine("docker", "e2e-host-death-init-", {
        imageCmd: marker.split(" "),
      });
      const holder = await spawnContainerHolder("docker", {
        image: IMAGE,
        dir: world.repo,
      });
      try {
        await vi.waitFor(
          () => {
            // The init script's own `sh`, and the image's sleep under it.
            expect(processesWith(marker).length).toBeGreaterThanOrEqual(2);
          },
          { timeout: 5000, interval: 50 },
        );
      } finally {
        holder.process.kill("SIGKILL");
      }

      await vi.waitFor(
        () => {
          expect(processesWith(marker)).toStrictEqual([]);
        },
        { timeout: 5000, interval: 100 },
      );
    }, 30_000);
  },
);
