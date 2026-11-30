import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { createSandbox, reattachSandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
import { seatbeltSkipsHere } from "./helpers/localAgents.js";

// v1's seatbelt({ create: { machServices } }) (#1695). The name checks run
// on every OS, at construction. The rules run on the real `sandbox-exec`: a
// small C program, compiled on the host, registers or looks up a
// Mach service by name and prints the kern_return_t. macOS only (it needs
// `cc`); the macOS CI job runs it. The macOS live check (seatbelt-chromium)
// runs a real browser.

const MACH_PROBE = String.raw`#include <mach/mach.h>
#include <servers/bootstrap.h>
#include <stdio.h>
#include <string.h>
int main(int argc, char **argv) {
  mach_port_t port = MACH_PORT_NULL;
  kern_return_t kr = strcmp(argv[1], "register") == 0
      ? bootstrap_check_in(bootstrap_port, argv[2], &port)
      : bootstrap_look_up(bootstrap_port, argv[2], &port);
  printf("%d\n", kr);
  return 0;
}
`;

/** bootstrap's "permission denied": what Seatbelt returns for a denied name. */
const NOT_PRIVILEGED = "1100";
/** bootstrap's "unknown service": the lookup was allowed, and nothing has the name. */
const UNKNOWN_SERVICE = "1102";
const SUCCESS = "0";
const RENDEZVOUS = "org.chromium.Chromium.MachPortRendezvousServer";

const HAS_CC =
  process.platform === "darwin" &&
  spawnSync("cc", ["--version"], { stdio: "ignore" }).status === 0;

type MachServices = NonNullable<
  NonNullable<Parameters<typeof seatbelt>[0]>["create"]
>["machServices"];

/** The message seatbelt() throws at construction, or "" if it doesn't throw. */
const constructionError = (machServices: MachServices): string => {
  try {
    seatbelt({ create: { machServices } });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

describe("seatbelt({ create: { machServices } }) names (v1)", () => {
  it.each([
    ["a bare *", "*"],
    ["an empty name", ""],
    ["a quote", 'com.example."x'],
    ["a backslash", String.raw`com.example.\x`],
    ["a paren", "com.example.(x)"],
    ["a space", "com.example x"],
    ["a * that isn't last", "com.*.example"],
  ])("rejects %s, in register and in lookup, on every OS", (_, name) => {
    expect(constructionError({ register: [name] })).toMatch(
      /^seatbelt\(\): machServices\.register has an invalid Mach service name/u,
    );
    expect(constructionError({ lookup: [name] })).toMatch(
      /^seatbelt\(\): machServices\.lookup has an invalid Mach service name/u,
    );
  });

  it("accepts plain names and prefixes", () => {
    expect(
      constructionError({
        register: ["org.chromium.*", "com.example.Service-1_a"],
        lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"],
      }),
    ).not.toMatch(/invalid Mach service name/u);
  });
});

describe.skipIf(seatbeltSkipsHere() || !HAS_CC)(
  "seatbelt({ create: { machServices } }) (v1)",
  () => {
    let tools = "";
    let probe = "";
    let state = "";
    const originalState = process.env["XDG_STATE_HOME"];

    beforeAll(() => {
      // Shown to the sandbox, read-only, through create.toolchainPaths.
      tools = realpathSync(mkdtempSync("/tmp/v1-mach-probe-"));
      writeFileSync(path.join(tools, "probe.c"), MACH_PROBE);
      probe = path.join(tools, "probe");
      execFileSync("cc", ["-w", "-o", probe, path.join(tools, "probe.c")]);
    });

    beforeEach(async () => {
      // Under /tmp, so the keeper's socket path fits macOS's 104-byte limit.
      state = await realpath(await mkdtemp("/tmp/v1-sb-chromium-"));
      process.env["XDG_STATE_HOME"] = state;
    });

    afterEach(async () => {
      process.env["XDG_STATE_HOME"] = originalState;
      await rm(state, { recursive: true, force: true });
    });

    afterAll(() => {
      rmSync(tools, { recursive: true, force: true });
    });

    const RECIPE = {
      register: ["org.chromium.*"],
      lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"],
    };
    const provider = (
      machServices: MachServices,
    ): ReturnType<typeof seatbelt> =>
      seatbelt({ create: { toolchainPaths: [tools], machServices } });

    /** The sandbox by id, reattached with no machServices, failing the test when it's gone. */
    const reattachOrFail = async (sandboxId: string) => {
      const handle = await reattachSandbox({
        provider: provider(undefined),
        sandboxId,
      });
      if (handle === undefined) {
        throw new Error("the sandbox should still be there");
      }
      return handle;
    };

    /** The probe's output for one `action` on `name`, made unique per call. */
    const run = async (
      sandbox: { exec: (command: string) => Promise<{ stdout: string }> },
      action: "register" | "lookup",
      name: string,
    ): Promise<string> => {
      const result = await sandbox.exec(`'${probe}' ${action} '${name}.$$'`);
      return result.stdout.trim();
    };

    it("denies Chromium's Mach registration and lookup by default", async () => {
      await using sandbox = await createSandbox({
        provider: seatbelt({ create: { toolchainPaths: [tools] } }),
      });

      const results = [
        await run(sandbox, "register", RENDEZVOUS),
        await run(sandbox, "lookup", RENDEZVOUS),
      ];

      expect(results).toStrictEqual([NOT_PRIVILEGED, NOT_PRIVILEGED]);
    });

    it("with the Chromium recipe, allows registering org.chromium.* and looking up only the rendezvous server", async () => {
      await using sandbox = await createSandbox({ provider: provider(RECIPE) });

      const results = [
        await run(sandbox, "register", RENDEZVOUS),
        await run(sandbox, "register", "org.chromium.Other"),
        await run(sandbox, "lookup", RENDEZVOUS),
        await run(sandbox, "register", "com.example.NotChromium"),
        await run(sandbox, "lookup", "org.chromium.Other"),
      ];

      expect(results).toStrictEqual([
        SUCCESS,
        SUCCESS,
        UNKNOWN_SERVICE,
        NOT_PRIVILEGED,
        NOT_PRIVILEGED,
      ]);
    });

    it("keeps machServices on reattach, which reads them back from the sandbox", async () => {
      await using sandbox = await createSandbox({ provider: provider(RECIPE) });
      const again = await reattachOrFail(sandbox.sandboxId);

      const results = [
        await run(again, "register", RENDEZVOUS),
        await run(again, "lookup", RENDEZVOUS),
      ];

      expect(results).toStrictEqual([SUCCESS, UNKNOWN_SERVICE]);
    });

    it("keeps the register and lookup lists apart", async () => {
      await using sandbox = await createSandbox({
        provider: provider({ register: ["com.example.sandcastle.regonly.*"] }),
      });

      const result = await run(
        sandbox,
        "lookup",
        "com.example.sandcastle.regonly",
      );

      expect(result).toBe(NOT_PRIVILEGED);
    });
  },
);
