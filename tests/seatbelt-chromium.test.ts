import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// seatbelt({ chromium: true }) (#1695), on the real Seatbelt: the Mach
// rules headless Chromium needs, and nothing past them. A small C program,
// compiled on the host, registers or looks up a Mach service by name and
// prints the kern_return_t. macOS only (it needs `cc`); the macOS CI job
// runs it. The macOS live check (seatbelt-chromium) runs a real browser.

const SEATBELT = NATIVE_PROVIDERS.find((p) => p.name === "seatbelt()");
if (SEATBELT === undefined) {
  throw new Error("NATIVE_PROVIDERS has no seatbelt() entry");
}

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

const HAS_CC =
  process.platform === "darwin" &&
  spawnSync("cc", ["--version"], { stdio: "ignore" }).status === 0;

describe.skipIf(skipsHere(SEATBELT) || !HAS_CC)(
  "seatbelt({ chromium })",
  () => {
    let tools = "";
    let probe = "";
    let repo = "";

    beforeAll(() => {
      assertUsable(SEATBELT);
      tools = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-mach-probe-")));
      writeFileSync(path.join(tools, "probe.c"), MACH_PROBE);
      probe = path.join(tools, "probe");
      execFileSync("cc", ["-w", "-o", probe, path.join(tools, "probe.c")]);
    });

    beforeEach(() => {
      repo = mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-chromium-"));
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

    afterAll(() => {
      rmSync(tools, { recursive: true, force: true });
    });

    /** Runs the probe for each `[action, name]` in one sandbox; its outputs, in order. */
    const probeAll = async (
      chromium: boolean | undefined,
      calls: readonly (readonly ["register" | "lookup", string])[],
    ): Promise<string[]> => {
      await using sandbox = await createSandbox({
        branch: "work",
        sandbox: seatbelt({
          mounts: [{ hostPath: tools, sandboxPath: tools, readonly: true }],
          ...(chromium === undefined ? {} : { chromium }),
        }),
        cwd: repo,
      });
      const results = await Promise.all(
        calls.map(async ([action, name]) =>
          sandbox.exec(`'${probe}' ${action} '${name}.$$'`),
        ),
      );
      return results.map((r) => r.stdout.trim());
    };

    const RENDEZVOUS = "org.chromium.Chromium.MachPortRendezvousServer";

    it("denies Chromium's Mach registration and lookup by default", async () => {
      const results = await probeAll(undefined, [
        ["register", RENDEZVOUS],
        ["lookup", RENDEZVOUS],
      ]);

      expect(results).toStrictEqual([NOT_PRIVILEGED, NOT_PRIVILEGED]);
    });

    it("denies them with chromium: false too", async () => {
      const results = await probeAll(false, [
        ["register", RENDEZVOUS],
        ["lookup", RENDEZVOUS],
      ]);

      expect(results).toStrictEqual([NOT_PRIVILEGED, NOT_PRIVILEGED]);
    });

    it("with chromium: true, allows registering org.chromium.* and looking up only the rendezvous server", async () => {
      const results = await probeAll(true, [
        ["register", RENDEZVOUS],
        ["register", "org.chromium.Other"],
        ["lookup", RENDEZVOUS],
        ["register", "com.example.NotChromium"],
        ["lookup", "org.chromium.Other"],
        ["lookup", "com.example.NotChromium"],
      ]);

      expect(results).toStrictEqual([
        SUCCESS,
        SUCCESS,
        UNKNOWN_SERVICE,
        NOT_PRIVILEGED,
        NOT_PRIVILEGED,
        NOT_PRIVILEGED,
      ]);
    });
  },
);
