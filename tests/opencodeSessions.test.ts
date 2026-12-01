import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BindMountSandboxHandle, ExecResult } from "@ai-hero/sandcastle";
import { opencode } from "@ai-hero/sandcastle";

// OpenCode v1 moves a session with `opencode export <id>` and
// `opencode import <file>`. OpenCode v2 moved both under `opencode session`
// and rejects the v1 forms, so capture and resume must work against whichever
// CLI the sandbox has.

const SESSION_ID = "ses_dcf1ba214ffe3M1v6UIBL43c64";
const SESSION_JSON = JSON.stringify({ info: { id: SESSION_ID }, messages: [] });

const ok = (stdout = ""): ExecResult => ({ stdout, stderr: "", exitCode: 0 });
const fail = (stderr: string): ExecResult => ({
  stdout: "",
  stderr,
  exitCode: 1,
});

interface FakeCli {
  /** What `opencode --version` prints, or `undefined` when it fails. */
  readonly version: string | undefined;
  /** Which command shapes this CLI accepts. */
  readonly shape: "v1" | "v2";
}

/** The v1 CLI as `opencode-ai@1.19.6` reports itself. */
const V1: FakeCli = { version: "1.19.6\n", shape: "v1" };
/** The v2 CLI as `@opencode/cli@2.4.3` reports itself. */
const V2: FakeCli = { version: "opencode v2.4.3\n", shape: "v2" };

type Groups = Record<string, string | undefined>;

/** A command this fake CLI knows: its pattern, and what it does. */
interface KnownCommand {
  readonly pattern: RegExp;
  readonly run: (groups: Groups) => ExecResult;
}

/**
 * A sandbox whose `opencode` behaves like the given CLI: it holds one session,
 * exports it to the redirect target, and records what it imports. Commands the
 * CLI doesn't know fail the way the real one does.
 */
const sandboxWith = (
  cli: FakeCli,
  sandboxDir: string,
): { handle: BindMountSandboxHandle; imported: string[] } => {
  const imported: string[] = [];
  const exportTo = ({ id = "", file = "" }: Groups): ExecResult => {
    if (id !== SESSION_ID) return fail(`Session not found: ${id}`);
    writeFileSync(file, SESSION_JSON);
    return ok();
  };
  const importFrom = ({ file = "" }: Groups): ExecResult => {
    imported.push(readFileSync(file, "utf8"));
    return ok(`Imported session: ${SESSION_ID}`);
  };
  const version = (): ExecResult =>
    cli.version === undefined ? fail("opencode: not found") : ok(cli.version);
  const v1: KnownCommand[] = [
    {
      pattern: /^opencode export '(?<id>[^']+)' > '(?<file>[^']+)'$/u,
      run: exportTo,
    },
    { pattern: /^opencode import '(?<file>[^']+)'$/u, run: importFrom },
  ];
  const v2: KnownCommand[] = [
    {
      pattern:
        /^opencode session export '(?<id>[^']+)' --standalone > '(?<file>[^']+)'$/u,
      run: exportTo,
    },
    {
      pattern: /^opencode session import '(?<file>[^']+)' --standalone$/u,
      run: importFrom,
    },
    {
      pattern: /^opencode (?:export|import) '(?<arg>[^']+)'/u,
      run: ({ arg = "" }) =>
        fail(`ERROR\n  Unexpected positional argument: "${arg}"`),
    },
  ];
  const known: KnownCommand[] = [
    { pattern: /^opencode --version$/u, run: version },
    { pattern: /^mkdir -p /u, run: () => ok() },
    ...(cli.shape === "v1" ? v1 : v2),
  ];
  const exec = async (command: string): Promise<ExecResult> => {
    for (const { pattern, run } of known) {
      const match = pattern.exec(command);
      if (match !== null) return run(match.groups ?? {});
    }
    return fail(`fake opencode sandbox: unexpected command ${command}`);
  };
  const handle: BindMountSandboxHandle = {
    worktreePath: "/sandbox/repo",
    sandboxTmpdir: sandboxDir,
    exec,
    copyFileIn: async (hostPath, sandboxPath) => {
      writeFileSync(sandboxPath, readFileSync(hostPath));
    },
    copyFileOut: async (sandboxPath, hostPath) => {
      writeFileSync(hostPath, readFileSync(sandboxPath));
    },
    close: async () => undefined,
  };
  return { handle, imported };
};

describe("opencode session capture and resume across CLI versions", () => {
  let hostDir = "";
  let sandboxDir = "";

  beforeEach(() => {
    hostDir = mkdtempSync(path.join(tmpdir(), "opencode-sessions-host-"));
    sandboxDir = mkdtempSync(path.join(tmpdir(), "opencode-sessions-sbx-"));
  });

  afterEach(() => {
    rmSync(hostDir, { recursive: true, force: true });
    rmSync(sandboxDir, { recursive: true, force: true });
  });

  const transferOn = (handle: BindMountSandboxHandle) => ({
    hostCwd: "/host/repo",
    sandboxCwd: "/sandbox/repo",
    sessionId: SESSION_ID,
    handle,
  });

  const storage = () =>
    opencode("opencode/big-pickle", {
      sessionStorage: { hostSessionsDir: hostDir },
    }).sessionStorage;

  it("captures a session from an OpenCode v2 CLI", async () => {
    const { handle } = sandboxWith(V2, sandboxDir);

    await storage().captureToHost(transferOn(handle));

    await expect(
      storage().readHostSession("/host/repo", SESSION_ID),
    ).resolves.toBe(SESSION_JSON);
  });

  it("resumes a captured session into an OpenCode v2 CLI", async () => {
    const { handle, imported } = sandboxWith(V2, sandboxDir);
    await storage().captureToHost(transferOn(handle));

    await storage().resumeIntoSandbox(transferOn(handle));

    expect(imported).toStrictEqual([SESSION_JSON]);
  });

  it("captures and resumes with an OpenCode v1 CLI", async () => {
    const { handle, imported } = sandboxWith(V1, sandboxDir);

    await storage().captureToHost(transferOn(handle));
    await storage().resumeIntoSandbox(transferOn(handle));

    await expect(
      storage().readHostSession("/host/repo", SESSION_ID),
    ).resolves.toBe(SESSION_JSON);
    expect(imported).toStrictEqual([SESSION_JSON]);
  });

  it("treats a CLI whose version can't be read as OpenCode v1", async () => {
    const { handle, imported } = sandboxWith(
      { version: undefined, shape: "v1" },
      sandboxDir,
    );

    await storage().captureToHost(transferOn(handle));
    await storage().resumeIntoSandbox(transferOn(handle));

    expect(imported).toStrictEqual([SESSION_JSON]);
  });

  it("names the failing v2 command and OpenCode's error when the export fails", async () => {
    const { handle } = sandboxWith(V2, sandboxDir);

    await expect(
      storage().captureToHost({ ...transferOn(handle), sessionId: "ses_gone" }),
    ).rejects.toThrow(
      /`opencode session export 'ses_gone' --standalone > .*` exited with code 1: Session not found: ses_gone/u,
    );
  });
});
