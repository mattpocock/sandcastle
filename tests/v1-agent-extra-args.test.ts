import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AgentProvider } from "@ai-hero/sandcastle/v1";
import {
  claudeCode,
  codex,
  copilot,
  createSandbox,
  cursor,
  opencode,
  pi,
} from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

// v1's `extraArgs` on every agent, and claudeCode()'s `maxBudgetUsd` and
// `maxTurns`, through a real session: the supervisor inside the sandbox
// rebuilds the agent and runs its command, whose CLI here is a stub that
// writes down the argv it was given. The stubs are installed the way npm
// installs an agent CLI: a `.cmd` shim on Windows, a bin script elsewhere.

const isWindows = process.platform === "win32";

const RECORD_ARGV = `
require("node:fs").writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));
`;

const BINS = ["claude", "codex", "pi", "agent", "opencode", "copilot"];

const installStubs = async (dir: string): Promise<void> => {
  await writeFile(path.join(dir, "stub.js"), RECORD_ARGV);
  await Promise.all(
    BINS.map(async (bin) =>
      isWindows
        ? writeFile(
            path.join(dir, `${bin}.cmd`),
            `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
          )
        : writeFile(
            path.join(dir, bin),
            `#!/usr/bin/env node\n${RECORD_ARGV}`,
            { mode: 0o755 },
          ),
    ),
  );
};

const ARGV = z.array(z.string());
const PROMPT = "Fix the bug.";
const EXTRA = ["--flag", `it's "two" words & $HOME`];
const SESSION = "0b6c1f0e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";

describe("v1 agents: extraArgs", () => {
  let rootDir = "";
  let bin = "";

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "x-"));
    bin = await mkdtemp(path.join(tmpdir(), "b-"));
    await installStubs(bin);
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(bin, { recursive: true, force: true });
  });

  /** The argv the agent's CLI gets in a session. */
  const argvOf = async (
    agent: AgentProvider,
    continued = false,
  ): Promise<readonly string[]> => {
    const sandbox = await createSandbox({
      provider: host({ create: { rootDir } }),
      env: { PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
    });
    try {
      await sandbox.session({
        agent,
        prompt: PROMPT,
        ...(continued
          ? {
              continueSession: {
                agent: agent.name,
                sessionId: SESSION,
                workingDirectory: sandbox.workingDirectory,
              },
            }
          : {}),
      });
      const written = await readFile(
        path.join(sandbox.workingDirectory, "argv.json"),
        "utf8",
      );
      return ARGV.parse(JSON.parse(written));
    } finally {
      await sandbox.close();
    }
  };

  it.each([
    {
      name: "claudeCode",
      agent: claudeCode("m", { extraArgs: EXTRA }),
      // v1 keeps Claude Code's stdin open for send().
      after: ["--input-format", "stream-json", "--replay-user-messages"],
    },
    { name: "codex", agent: codex("m", { extraArgs: EXTRA }), after: [] },
    { name: "pi", agent: pi("m", { extraArgs: EXTRA }), after: [] },
    { name: "copilot", agent: copilot("m", { extraArgs: EXTRA }), after: [] },
    { name: "cursor", agent: cursor("m", { extraArgs: EXTRA }), after: [] },
    {
      name: "opencode",
      agent: opencode("m", { extraArgs: EXTRA }),
      after: [],
    },
  ])(
    "$name gets them verbatim, after Sandcastle's own flags",
    async ({ agent, after }) => {
      const argv = await argvOf(agent);

      const tail = [...EXTRA, ...after];
      expect(argv.slice(-tail.length)).toStrictEqual(tail);
      expect(argv).toContain("m");
    },
  );

  it.each([
    {
      name: "codex",
      agent: codex("m", { extraArgs: EXTRA }),
      // `codex exec resume` reads the prompt from stdin only after a `-`.
      resume: ["exec", "resume", SESSION],
      after: ["-"],
    },
    {
      name: "opencode",
      agent: opencode("m", { extraArgs: EXTRA }),
      resume: ["--session", SESSION],
      after: [],
    },
    {
      name: "copilot",
      agent: copilot("m", { extraArgs: EXTRA }),
      resume: [`--resume=${SESSION}`],
      after: [],
    },
    {
      name: "cursor",
      agent: cursor("m", { extraArgs: EXTRA }),
      resume: [`--resume=${SESSION}`],
      after: [],
    },
    {
      name: "pi",
      agent: pi("m", { extraArgs: EXTRA }),
      resume: ["--session", SESSION],
      after: [],
    },
  ])(
    "$name: a continued session gets them after its resume flags",
    async ({ agent, resume, after }) => {
      const argv = await argvOf(agent, true);

      const tail = [...EXTRA, ...after];
      expect(argv.slice(-tail.length)).toStrictEqual(tail);
      const at = argv.indexOf(String(resume[0]));
      expect(argv.slice(at, at + resume.length)).toStrictEqual(resume);
      expect(at).toBeLessThan(argv.length - tail.length);
    },
  );

  // cmd.exe, which runs npm's `.cmd` shims, re-parses each argument.
  it.skipIf(isWindows)(
    "each one reaches the agent verbatim, however it is quoted",
    async () => {
      const nasty = [
        "has spaces",
        "",
        "single ' quote",
        'double " quote',
        "$HOME `whoami` $(id)",
        "semi; amp & pipe |",
      ];
      const argv = await argvOf(claudeCode("m", { extraArgs: nasty }));
      const tail = [
        ...nasty,
        "--input-format",
        "stream-json",
        "--replay-user-messages",
      ];
      expect(argv.slice(-tail.length)).toStrictEqual(tail);
    },
  );

  it("claudeCode passes neither cap by default", async () => {
    const argv = await argvOf(claudeCode("m"));

    expect(argv).not.toContain("--max-budget-usd");
    expect(argv).not.toContain("--max-turns");
  });

  it("claudeCode's maxBudgetUsd and maxTurns cap the session", async () => {
    const argv = await argvOf(
      claudeCode("m", { maxBudgetUsd: 2.5, maxTurns: 40 }),
    );

    expect(argv[argv.indexOf("--max-budget-usd") + 1]).toBe("2.5");
    expect(argv[argv.indexOf("--max-turns") + 1]).toBe("40");
  });
});

describe("v1 agents: options that can't work throw when the agent is made", () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "claudeCode rejects maxBudgetUsd %s",
    (maxBudgetUsd) => {
      expect(() => claudeCode("m", { maxBudgetUsd })).toThrow(
        /maxBudgetUsd must be a positive, finite number/u,
      );
    },
  );

  it.each([0, -3, 1.5, Number.NaN])(
    "claudeCode rejects maxTurns %s",
    (maxTurns) => {
      expect(() => claudeCode("m", { maxTurns })).toThrow(
        /maxTurns must be a positive integer/u,
      );
    },
  );

  it("extraArgs can't be a function, which couldn't cross into the sandbox", () => {
    expect(() =>
      // @ts-expect-error a list only
      claudeCode("m", { extraArgs: () => ["--max-budget-usd", "5"] }),
    ).toThrow(/`extraArgs` must be a list/u);
  });
});
