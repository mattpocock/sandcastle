import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import type { SandboxProvider } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";

// docker() and podman() give the container the sandbox's env without putting
// its values on `<engine> run`'s command line, where any local process could
// read them: each key goes on argv as `-e KEY`, and its value goes in the
// CLI's own env. Keys the CLI reads itself (HOME, DOCKER_HOST, ...), or its
// dynamic loader reads (LD_PRELOAD, DYLD_*, ...), keep `-e KEY=value`, so the
// CLI keeps the host's. No real engine runs here: a
// fake `docker`/`podman` on PATH (tests/helpers/fakeEngine.ts) resolves each
// `-e` the way the real CLIs do. The fake is a POSIX shell script, so these
// don't run on Windows.

const SECRET = "s3cr3t-value-7f9a";

describe.skipIf(process.platform === "win32").each([
  { engine: "docker", provider: docker },
  { engine: "podman", provider: podman },
] as const)("$engine() env on `$engine run`", ({ engine, provider }) => {
  let world: FakeEngineWorld;

  beforeEach(() => {
    world = setUpFakeEngine(engine, "e2e-env-argv-");
  });

  afterEach(() => {
    world.cleanup();
  });

  /** Starts a sandbox on `sandbox` and closes it. */
  const start = async (sandbox: SandboxProvider): Promise<void> => {
    const handle = await createSandbox({
      branch: "w",
      cwd: world.repo,
      sandbox,
    });
    await handle.close();
  };

  it("passes each key as `-e KEY` and its value through the CLI's env", async () => {
    await start(provider({ env: { API_TOKEN: SECRET } }));

    const args = world.runArgs();
    expect(args[0]).toBe("run");
    expect(args.filter((arg) => arg.includes(SECRET))).toStrictEqual([]);
    expect(args.join(" ")).toContain("-e API_TOKEN");
    expect(world.cliEnv("API_TOKEN")).toBe(SECRET);
    expect(world.containerEnv()["API_TOKEN"]).toBe(SECRET);
  }, 30_000);

  it("gives the container the sandbox's value of a key the host has too", async () => {
    vi.stubEnv("API_TOKEN", "host-value");

    await start(provider({ env: { API_TOKEN: SECRET } }));

    expect(world.runArgs().filter((arg) => arg.includes(SECRET))).toStrictEqual(
      [],
    );
    expect(world.containerEnv()["API_TOKEN"]).toBe(SECRET);
  }, 30_000);

  it("leaves the CLI the host's HOME and engine config, with the sandbox's on its command line", async () => {
    vi.stubEnv("DOCKER_HOST", undefined);
    const hostHome = process.env["HOME"];

    await start(provider({ env: { DOCKER_HOST: "tcp://sandbox:2375" } }));

    expect(world.cliEnv("HOME")).toBe(hostHome);
    expect(world.cliEnv("DOCKER_HOST")).toBeUndefined();
    expect(world.containerEnv()["HOME"]).toBe("/home/agent");
    expect(world.containerEnv()["DOCKER_HOST"]).toBe("tcp://sandbox:2375");
  }, 30_000);

  it("leaves the CLI the host's dynamic-loader keys, with the sandbox's on its command line", async () => {
    // The loader of the host's CLI process reads these, not just the
    // container: paths that exist only in the image must stay out of it.
    vi.stubEnv("LD_PRELOAD", undefined);
    vi.stubEnv("LD_LIBRARY_PATH", "/host/lib");
    vi.stubEnv("DYLD_INSERT_LIBRARIES", undefined);

    await start(
      provider({
        env: {
          LD_PRELOAD: "/opt/app/lib/libshim.so",
          LD_LIBRARY_PATH: "/opt/app/lib",
          DYLD_INSERT_LIBRARIES: "/opt/app/lib/libshim.dylib",
          API_TOKEN: SECRET,
        },
      }),
    );

    expect(world.cliEnv("LD_PRELOAD")).toBeUndefined();
    expect(world.cliEnv("LD_LIBRARY_PATH")).toBe("/host/lib");
    expect(world.cliEnv("DYLD_INSERT_LIBRARIES")).toBeUndefined();
    const args = world.runArgs();
    expect(args).toContain("LD_PRELOAD=/opt/app/lib/libshim.so");
    expect(args).toContain("LD_LIBRARY_PATH=/opt/app/lib");
    expect(args).toContain("DYLD_INSERT_LIBRARIES=/opt/app/lib/libshim.dylib");
    expect(args.filter((arg) => arg.includes(SECRET))).toStrictEqual([]);
    expect(world.containerEnv()).toMatchObject({
      LD_PRELOAD: "/opt/app/lib/libshim.so",
      LD_LIBRARY_PATH: "/opt/app/lib",
      DYLD_INSERT_LIBRARIES: "/opt/app/lib/libshim.dylib",
      API_TOKEN: SECRET,
    });
  }, 30_000);

  it("passes a dynamic-loader key whose value is the host's as `-e KEY`", async () => {
    vi.stubEnv("LD_LIBRARY_PATH", "/shared/lib");

    await start(provider({ env: { LD_LIBRARY_PATH: "/shared/lib" } }));

    expect(world.runArgs().join(" ")).toContain("-e LD_LIBRARY_PATH -e");
    expect(world.cliEnv("LD_LIBRARY_PATH")).toBe("/shared/lib");
    expect(world.containerEnv()["LD_LIBRARY_PATH"]).toBe("/shared/lib");
  }, 30_000);

  it("keeps an empty value", async () => {
    await start(provider({ env: { EMPTY: "" } }));

    expect(world.containerEnv()["EMPTY"]).toBe("");
  }, 30_000);
});
