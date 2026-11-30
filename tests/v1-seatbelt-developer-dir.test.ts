import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
import { seatbeltSkipsHere } from "./helpers/localAgents.js";

// v1's seatbelt() and the developer dir (#1689): `/usr/bin/git` is an xcrun
// shim, which loads libxcrun and the real git from the active developer
// dir. On the real `sandbox-exec`, so macOS only; the macOS CI job runs it.
// The fallback to `xcode-select -p` when /var/db/xcode_select_link is
// missing needs the link deleted, so the macOS live check
// (seatbelt-no-xcode-link) covers it.

/** The host's active developer dir, as a real path, or undefined. */
const hostDeveloperDir = (): string | undefined => {
  try {
    return realpathSync(
      execFileSync("xcode-select", ["-p"], { encoding: "utf8" }).trim(),
    );
  } catch {
    return undefined;
  }
};

const DEVELOPER_DIR = hostDeveloperDir();
const BUNDLE =
  DEVELOPER_DIR === undefined
    ? undefined
    : /^(?<bundle>.+\.app)\/Contents\/Developer$/u.exec(DEVELOPER_DIR)
        ?.groups?.["bundle"];

describe.skipIf(seatbeltSkipsHere())(
  "seatbelt() (v1) and the developer dir",
  () => {
    let state = "";
    const originalState = process.env["XDG_STATE_HOME"];

    beforeEach(async () => {
      // Under /tmp, so the keeper's socket path fits macOS's 104-byte limit.
      state = await realpath(await mkdtemp("/tmp/v1-sb-devdir-"));
      process.env["XDG_STATE_HOME"] = state;
    });

    afterEach(async () => {
      process.env["XDG_STATE_HOME"] = originalState;
      await rm(state, { recursive: true, force: true });
    });

    it.skipIf(DEVELOPER_DIR === undefined)(
      "runs the /usr/bin/git shim with nothing on stderr, twice",
      async () => {
        await using sandbox = await createSandbox({ provider: seatbelt() });

        await sandbox.exec({ command: "/usr/bin/git --version" });
        const warm = await sandbox.exec({ command: "/usr/bin/git --version" });

        expect(warm.stderr).toBe("");
      },
      60_000,
    );

    it("caches xcrun's lookups in the sandbox's own tmp, unless the env says otherwise", async () => {
      await using sandbox = await createSandbox({ provider: seatbelt() });

      const result = await sandbox.exec('printf %s "$xcrun_db"');
      const tmp = await sandbox.exec('printf %s "$TMPDIR"');
      const own = await sandbox.exec({
        command: 'printf %s "$xcrun_db"',
        env: { xcrun_db: "/from-command" },
      });

      expect(result.stdout).toBe(`${tmp.stdout}/xcrun_db`);
      expect(own.stdout).toBe("/from-command");
    });

    it.skipIf(BUNDLE === undefined)(
      "reads an Xcode.app developer dir's Contents, but nothing else of the bundle, and writes none of it",
      async () => {
        const bundle = String(BUNDLE);
        await using sandbox = await createSandbox({ provider: seatbelt() });

        const contents = await sandbox.exec({
          command: `ls '${bundle}/Contents/SharedFrameworks' >/dev/null`,
          allowFailure: true,
        });
        const outside = await sandbox.exec({
          command: `ls '${bundle}' >/dev/null`,
          allowFailure: true,
        });
        const probe = `${bundle}/Contents/sandcastle-write-probe`;
        const write = await sandbox.exec({
          command: `touch '${probe}'`,
          allowFailure: true,
        });

        expect(contents.exitCode).toBe(0);
        expect(outside.exitCode).not.toBe(0);
        expect(write.exitCode).not.toBe(0);
        expect(existsSync(probe)).toBe(false);
      },
      60_000,
    );
  },
);
