import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AgentProvider,
  BindMountSandboxHandle,
} from "@ai-hero/sandcastle";
import {
  claudeCode,
  codex,
  copilot,
  createBindMountSandboxProvider,
  cursor,
  opencode,
  pi,
  run,
  vibe,
} from "@ai-hero/sandcastle";

// `extraArgs` on every agent provider: CLI arguments appended to the print
// command after Sandcastle's own flags. Each command a provider builds runs
// through a real POSIX shell against a fake agent CLI that prints the argv it
// received, so these show exactly what the agent would be given. The fakes
// are shebang scripts, so these don't run on Windows.

const ARGV_PRINTER = `#!/usr/bin/env node
const fs = require("node:fs");
const stdin = process.env.READ_STDIN === "1" ? fs.readFileSync(0, "utf8") : null;
process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), stdin }));
`;

const AGENT_BINS = [
  "claude",
  "codex",
  "pi",
  "agent",
  "opencode",
  "copilot",
  "vibe",
];

interface Printed {
  readonly argv: readonly string[];
  readonly stdin: string | null;
}

const isPrinted = (value: unknown): value is Printed =>
  typeof value === "object" &&
  value !== null &&
  "argv" in value &&
  Array.isArray(value.argv);

let binDir = "";
let repo = "";

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "agent-extra-args-"));
  for (const bin of AGENT_BINS) {
    const file = path.join(binDir, bin);
    writeFileSync(file, ARGV_PRINTER);
    chmodSync(file, 0o755);
  }
  repo = mkdtempSync(path.join(tmpdir(), "agent-extra-args-repo-"));
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  };
  git("init", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# repo\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "init");
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

const PROMPT = "Fix the bug.";
const SESSION = "0b6c1f0e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";

/** Run the provider's print command in `sh` and return the argv the agent got. */
const printedArgv = (agent: AgentProvider, resumeSession?: string): Printed => {
  const { command, stdin } = agent.buildPrintCommand({
    prompt: PROMPT,
    dangerouslySkipPermissions: true,
    resumeSession,
  });
  const result = spawnSync("sh", ["-c", command], {
    input: stdin ?? "",
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
      READ_STDIN: stdin === undefined ? "0" : "1",
    },
  });
  const parsed: unknown = JSON.parse(result.stdout);
  if (!isPrinted(parsed)) {
    throw new Error(`unexpected printer output: ${result.stdout}`);
  }
  return parsed;
};

describe.skipIf(process.platform === "win32")(
  "agent provider extraArgs",
  () => {
    it("claudeCode: extraArgs come after Sandcastle's flags, prompt still on stdin", () => {
      const printed = printedArgv(
        claudeCode("claude-opus-5-5", {
          extraArgs: ["--max-budget-usd", "5"],
        }),
      );
      expect(printed.argv.slice(-2)).toStrictEqual(["--max-budget-usd", "5"]);
      expect(printed.argv).toContain("--output-format");
      expect(printed.stdin).toBe(PROMPT);
    });

    it("codex: extraArgs come after Sandcastle's flags on a fresh run", () => {
      const printed = printedArgv(
        codex("gpt-5.4", { extraArgs: ["-c", "developer_instructions=x"] }),
      );
      expect(printed.argv.slice(-2)).toStrictEqual([
        "-c",
        "developer_instructions=x",
      ]);
      expect(printed.stdin).toBe(PROMPT);
    });

    it("codex: on resume, extraArgs go before the stdin prompt marker", () => {
      const printed = printedArgv(
        codex("gpt-5.4", { extraArgs: ["-c", "developer_instructions=x"] }),
        SESSION,
      );
      expect(printed.argv.slice(0, 3)).toStrictEqual([
        "exec",
        "resume",
        SESSION,
      ]);
      expect(printed.argv.slice(-3)).toStrictEqual([
        "-c",
        "developer_instructions=x",
        "-",
      ]);
    });

    it("cursor: extraArgs come after Sandcastle's flags, prompt on stdin", () => {
      const printed = printedArgv(
        cursor("composer-2", { extraArgs: ["--approve-mcps"] }),
      );
      expect(printed.argv.slice(-1)).toStrictEqual(["--approve-mcps"]);
      expect(printed.argv).toContain("--force");
      expect(printed.stdin).toBe(PROMPT);
    });

    it("opencode: extraArgs come after Sandcastle's flags, prompt on stdin", () => {
      const printed = printedArgv(
        opencode("anthropic/claude-opus-5-5", {
          extraArgs: ["--file", "notes.md"],
        }),
        SESSION,
      );
      expect(printed.argv.slice(-2)).toStrictEqual(["--file", "notes.md"]);
      expect(printed.argv).toContain("--session");
      expect(printed.stdin).toBe(PROMPT);
    });

    it("copilot: extraArgs come after Sandcastle's flags", () => {
      const printed = printedArgv(
        copilot("gpt-5.4", { extraArgs: ["--max-ai-credits", "30"] }),
        SESSION,
      );
      expect(printed.argv.slice(-2)).toStrictEqual(["--max-ai-credits", "30"]);
      expect(printed.argv).toContain(`--resume=${SESSION}`);
      expect(printed.stdin).toBe(PROMPT);
    });

    it("vibe: extraArgs come after Sandcastle's flags", () => {
      const printed = printedArgv(
        vibe("mistral-large-4-0", { extraArgs: ["--max-price", "0.5"] }),
        SESSION,
      );
      expect(printed.argv.slice(-2)).toStrictEqual(["--max-price", "0.5"]);
      expect(printed.argv).toContain("--resume");
      expect(printed.stdin).toBe(PROMPT);
    });

    it("pi: extraArgs come after Sandcastle's flags, prompt still on stdin", () => {
      const printed = printedArgv(
        pi("anthropic/claude-opus-5-5", { extraArgs: ["--approve"] }),
        SESSION,
      );
      expect(printed.argv.slice(-1)).toStrictEqual(["--approve"]);
      expect(printed.argv).toContain("--session");
      expect(printed.stdin).toBe(PROMPT);
    });

    it("each extra arg reaches the agent verbatim, however it is quoted", () => {
      const nasty = [
        "has spaces",
        "",
        "single ' quote",
        'double " quote',
        "$HOME `whoami` $(id)",
        "semi; amp & pipe |",
      ];
      const printed = printedArgv(claudeCode("m", { extraArgs: nasty }));
      expect(printed.argv.slice(-nasty.length)).toStrictEqual(nasty);
    });

    it("a function is called afresh for every iteration", async () => {
      let calls = 0;
      const commands: string[] = [];
      const sandbox = createBindMountSandboxProvider({
        name: "recording",
        create: async (options): Promise<BindMountSandboxHandle> => ({
          worktreePath: options.worktreePath,
          exec: async (command) => {
            commands.push(command);
            return { stdout: "", stderr: "", exitCode: 0 };
          },
          copyFileIn: async () => undefined,
          copyFileOut: async () => undefined,
          close: async () => undefined,
        }),
      });

      await run({
        agent: claudeCode("m", {
          captureSessions: false,
          extraArgs: () => {
            calls += 1;
            return ["--max-budget-usd", String(calls)];
          },
        }),
        sandbox,
        cwd: repo,
        prompt: "Loop.",
        maxIterations: 2,
        branchStrategy: { type: "head" },
        logging: { type: "file", path: path.join(repo, "run.log") },
      });

      const agentCommands = commands.filter((c) => c.startsWith("claude "));
      expect(agentCommands).toHaveLength(2);
      expect(agentCommands[0]).toMatch(/ '--max-budget-usd' '1'$/u);
      expect(agentCommands[1]).toMatch(/ '--max-budget-usd' '2'$/u);
    });
  },
);

describe.skipIf(process.platform === "win32")(
  "claudeCode maxBudgetUsd and maxTurns",
  () => {
    const valueAfter = (argv: readonly string[], flag: string) =>
      argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined;

    it("maxBudgetUsd caps each claude invocation with --max-budget-usd", () => {
      const printed = printedArgv(claudeCode("m", { maxBudgetUsd: 2.5 }));
      expect(valueAfter(printed.argv, "--max-budget-usd")).toBe("2.5");
    });

    it("maxTurns caps each claude invocation with --max-turns", () => {
      const printed = printedArgv(claudeCode("m", { maxTurns: 40 }));
      expect(valueAfter(printed.argv, "--max-turns")).toBe("40");
    });

    it("neither flag is passed by default", () => {
      const printed = printedArgv(claudeCode("m"));
      expect(printed.argv).not.toContain("--max-budget-usd");
      expect(printed.argv).not.toContain("--max-turns");
    });
  },
);

// Validation needs no shell, so it runs everywhere.
describe("claudeCode limits validation", () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "claudeCode() rejects maxBudgetUsd %s",
    (maxBudgetUsd) => {
      expect(() => claudeCode("m", { maxBudgetUsd })).toThrow(
        /maxBudgetUsd must be a positive, finite number/u,
      );
    },
  );

  it.each([0, -3, 1.5, Number.NaN])(
    "claudeCode() rejects maxTurns %s",
    (maxTurns) => {
      expect(() => claudeCode("m", { maxTurns })).toThrow(
        /maxTurns must be a positive integer/u,
      );
    },
  );
});
