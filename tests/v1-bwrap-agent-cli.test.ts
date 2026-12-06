import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { bwrap } from "@ai-hero/sandcastle/v1/sandboxes/bwrap";
import { bwrapSkipsHere } from "./helpers/localAgents.js";
import { createTempGitRepo, runCli } from "./helpers/runCli.js";

// init's agent CLI check and bwrap() must agree: init warns exactly when the
// agent CLI it finds on the host PATH won't run inside the sandbox. Each case
// also pins what the sandbox does, so agreement can't come from both breaking.
// Skipped off Linux and where bwrap is missing, but a missing bwrap fails
// when CI is set.

/** A stand-in `claude` in `dir` (created if missing); returns `dir`. */
const writeClaude = (dir: string): string => {
  mkdirSync(dir, { recursive: true });
  const claude = path.join(dir, "claude");
  writeFileSync(claude, "#!/bin/sh\necho stand-in claude\n");
  chmodSync(claude, 0o755);
  return dir;
};

/** The host dir holding `command`: the sandbox needs node, git and gh. */
const dirOf = (command: string): string =>
  path.dirname(
    execFileSync("sh", ["-c", `command -v ${command}`], {
      encoding: "utf8",
    }).trim(),
  );

describe.skipIf(bwrapSkipsHere())(
  "bwrap() (v1) and init's agent CLI check",
  () => {
    let scratch = "";
    let state = "";
    const originalEnv = {
      HOME: process.env["HOME"],
      PATH: process.env["PATH"],
      XDG_STATE_HOME: process.env["XDG_STATE_HOME"],
    };
    // node, git and gh only: never the host's own agent CLIs.
    const toolchain = [
      ...new Set(["node", "git", "gh"].map((command) => dirOf(command))),
    ];

    beforeEach(() => {
      scratch = mkdtempSync(path.join(tmpdir(), "v1-bwrap-agent-cli-"));
      state = mkdtempSync(path.join(tmpdir(), "v1-ac-"));
      process.env["XDG_STATE_HOME"] = state;
    });

    afterEach(() => {
      process.env["HOME"] = originalEnv.HOME;
      process.env["PATH"] = originalEnv.PATH;
      process.env["XDG_STATE_HOME"] = originalEnv.XDG_STATE_HOME;
      rmSync(scratch, { recursive: true, force: true });
      rmSync(state, { recursive: true, force: true });
    });

    it.each([
      ["only in the home dir", false, (home: string) => writeClaude(home)],
      [
        "only in an ancestor of the home dir",
        false,
        (home: string) => writeClaude(path.dirname(home)),
      ],
      [
        "symlinked from a PATH dir into the home dir",
        false,
        (home: string) => {
          const bin = path.join(scratch, "bin");
          mkdirSync(bin);
          symlinkSync(
            path.join(writeClaude(home), "claude"),
            path.join(bin, "claude"),
          );
          return bin;
        },
      ],
      [
        "in an allowed PATH dir",
        true,
        () => writeClaude(path.join(scratch, "bin")),
      ],
    ])(
      "init warns about the agent CLI exactly when bwrap() can't run it: %s",
      async (_case, runs, placeClaude) => {
        const home = path.join(scratch, "home", "dev");
        mkdirSync(home, { recursive: true });
        const hostPath = [placeClaude(home), ...toolchain].join(":");
        process.env["HOME"] = home;
        process.env["PATH"] = hostPath;
        const initRepo = createTempGitRepo();

        try {
          const init = await runCli(
            ["init", "--sandbox", "bwrap", "--agent", "claude-code"],
            { cwd: initRepo.dir, path: hostPath, env: { HOME: home } },
          );
          await using sandbox = await createSandbox({ provider: bwrap() });
          const run = await sandbox.exec({
            command: "claude",
            allowFailure: true,
          });

          expect(init.exitCode).toBe(0);
          const initWarns = `${init.stdout}${init.stderr}`.includes(
            "claude.ai/install.sh",
          );
          // Only the stand-in prints this, so it ran.
          const sandboxRuns = run.stdout === "stand-in claude\n";
          expect({ initWarns, sandboxRuns }).toStrictEqual({
            initWarns: !runs,
            sandboxRuns: runs,
          });
        } finally {
          initRepo.cleanup();
        }
      },
      60_000,
    );
  },
);
