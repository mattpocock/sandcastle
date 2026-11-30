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

// v1's seatbelt({ create: { chromium } }) (#1695), on the real
// `sandbox-exec`: the Mach rules headless Chromium needs, and nothing past
// them. A small C program, compiled on the host, registers or looks up a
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

describe.skipIf(seatbeltSkipsHere() || !HAS_CC)(
  "seatbelt({ create: { chromium } }) (v1)",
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

    const provider = (chromium: boolean): ReturnType<typeof seatbelt> =>
      seatbelt({ create: { toolchainPaths: [tools], chromium } });

    /** The sandbox by id, reattached with chromium off, failing the test when it's gone. */
    const reattachOrFail = async (sandboxId: string) => {
      const handle = await reattachSandbox({
        provider: provider(false),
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

    it("with chromium: true, allows registering org.chromium.* and looking up only the rendezvous server", async () => {
      await using sandbox = await createSandbox({ provider: provider(true) });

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

    it("keeps chromium on reattach, which reads it back from the sandbox", async () => {
      await using sandbox = await createSandbox({ provider: provider(true) });
      const again = await reattachOrFail(sandbox.sandboxId);

      const result = await run(again, "register", RENDEZVOUS);

      expect(result).toBe(SUCCESS);
    });
  },
);
