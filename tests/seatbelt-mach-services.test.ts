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

// seatbelt({ machServices }) (#1695). The name checks run on every OS, at
// construction. The rules run on the real Seatbelt: a small C program,
// compiled on the host, registers or looks up a Mach service by name and
// prints the kern_return_t. macOS only (it needs `cc`); the macOS CI job runs
// it. The macOS live check (seatbelt-chromium) runs a real browser.

/** The message seatbelt() throws at construction, or "" if it doesn't throw. */
const constructionError = (
  machServices: NonNullable<Parameters<typeof seatbelt>[0]>["machServices"],
): string => {
  try {
    seatbelt({ machServices });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

describe("seatbelt({ machServices }) names", () => {
  it.each([
    ["a bare *", "*"],
    ["an empty name", ""],
    ["a quote", 'com.example."x'],
    ["a backslash", String.raw`com.example.\x`],
    ["an open paren", "com.example.(x"],
    ["a close paren", "com.example.x)"],
    ["a semicolon", "com.example;x"],
    ["a space", "com.example x"],
    ["a newline", "com.example\nx"],
    ["a * that isn't last", "com.*.example"],
    ["two *s", "com.example.**"],
  ])("rejects %s, in register and in lookup, on every OS", (_, name) => {
    expect(constructionError({ register: [name] })).toMatch(
      /^seatbelt\(\): machServices\.register has an invalid Mach service name/u,
    );
    expect(constructionError({ lookup: ["com.example.ok", name] })).toMatch(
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
  "seatbelt({ machServices }) on the real Seatbelt",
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

    type MachServices = NonNullable<
      Parameters<typeof seatbelt>[0]
    >["machServices"];

    /**
     * Runs the probe for each `[action, name]` in one sandbox; its outputs, in
     * order. A name ending in `.` gets the shell's pid appended, so two runs
     * never register the same name.
     */
    const probeAll = async (
      machServices: MachServices,
      calls: readonly (readonly ["register" | "lookup", string])[],
    ): Promise<string[]> => {
      await using sandbox = await createSandbox({
        branch: "work",
        sandbox: seatbelt({
          mounts: [{ hostPath: tools, sandboxPath: tools, readonly: true }],
          ...(machServices === undefined ? {} : { machServices }),
        }),
        cwd: repo,
      });
      const results = await Promise.all(
        calls.map(async ([action, name]) =>
          sandbox.exec(
            `'${probe}' ${action} '${name}'${name.endsWith(".") ? "$$" : ""}`,
          ),
        ),
      );
      return results.map((r) => r.stdout.trim());
    };

    const RENDEZVOUS = "org.chromium.Chromium.MachPortRendezvousServer.";

    it("denies Chromium's Mach registration and lookup by default", async () => {
      const results = await probeAll(undefined, [
        ["register", RENDEZVOUS],
        ["lookup", RENDEZVOUS],
      ]);

      expect(results).toStrictEqual([NOT_PRIVILEGED, NOT_PRIVILEGED]);
    });

    it("denies them with empty lists too", async () => {
      const results = await probeAll({ register: [], lookup: [] }, [
        ["register", RENDEZVOUS],
        ["lookup", RENDEZVOUS],
      ]);

      expect(results).toStrictEqual([NOT_PRIVILEGED, NOT_PRIVILEGED]);
    });

    it("with the Chromium recipe, allows registering org.chromium.* and looking up only the rendezvous server", async () => {
      const results = await probeAll(
        {
          register: ["org.chromium.*"],
          lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"],
        },
        [
          ["register", RENDEZVOUS],
          ["register", "org.chromium.Other."],
          ["lookup", RENDEZVOUS],
          ["register", "com.example.NotChromium."],
          ["lookup", "org.chromium.Other."],
          ["lookup", "com.example.NotChromium."],
        ],
      );

      expect(results).toStrictEqual([
        SUCCESS,
        SUCCESS,
        UNKNOWN_SERVICE,
        NOT_PRIVILEGED,
        NOT_PRIVILEGED,
        NOT_PRIVILEGED,
      ]);
    });

    it("matches a name without a * exactly, not as a prefix", async () => {
      const name = `com.example.sandcastle.exact${String(process.pid)}${String(Date.now())}`;
      const results = await probeAll(
        { register: [name], lookup: [`${name}.lookup`] },
        [
          ["register", name],
          ["register", `${name}.longer`],
          ["lookup", `${name}.lookup`],
          ["lookup", `${name}.lookup.longer`],
        ],
      );

      expect(results).toStrictEqual([
        SUCCESS,
        NOT_PRIVILEGED,
        UNKNOWN_SERVICE,
        NOT_PRIVILEGED,
      ]);
    });

    it("keeps the register and lookup lists apart", async () => {
      const results = await probeAll(
        { register: ["com.example.sandcastle.regonly.*"] },
        [["lookup", "com.example.sandcastle.regonly."]],
      );

      expect(results).toStrictEqual([NOT_PRIVILEGED]);
    });
  },
);
