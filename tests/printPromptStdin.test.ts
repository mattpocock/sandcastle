import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type {
  AgentProvider,
  BindMountSandboxHandle,
} from "@ai-hero/sandcastle";
import {
  copilot,
  createBindMountSandboxProvider,
  cursor,
  opencode,
  run,
  vibe,
} from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

// cursor(), opencode(), copilot() and vibe() hand the prompt to their agent on stdin,
// as claudeCode(), codex() and pi() do. A prompt on the command line fails
// before the agent starts once it passes Linux's per-argument limit (128 KiB,
// `spawn E2BIG`, #968), and on Windows whenever it has a newline, since npm's
// `.cmd` shims run under cmd.exe (#1291; see no-sandbox.windows.test.ts).

const isWindows = process.platform === "win32";

/** A multi-line prompt past Linux's 128 KiB per-argument limit (~210 KB). */
const LARGE_PROMPT = Array.from(
  { length: 4000 },
  (_, i) => `Line ${i}: fix "the bug" in it's & | ^ %PATH% $HOME.`,
).join("\n");

const HOST_PATH = process.env.PATH ?? "";

const AGENTS: readonly {
  readonly name: string;
  readonly bin: string;
  readonly make: (env?: Record<string, string>) => AgentProvider;
}[] = [
  {
    name: "cursor",
    bin: "agent",
    make: (env) => cursor("composer-2", { env, captureSessions: false }),
  },
  {
    name: "opencode",
    bin: "opencode",
    make: (env) =>
      opencode("anthropic/claude-opus-5-5", { env, captureSessions: false }),
  },
  {
    name: "copilot",
    bin: "copilot",
    make: (env) => copilot("gpt-5.4", { env, captureSessions: false }),
  },
  {
    name: "vibe",
    bin: "vibe",
    make: (env) => vibe("mistral-large-4-0", { env, captureSessions: false }),
  },
];

let repo = "";

beforeAll(() => {
  repo = mkdtempSync(path.join(tmpdir(), "print-prompt-stdin-"));
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  };
  git("init", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# repo\n");
  git("add", ".");
  git("commit", "-m", "init");
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("print prompt on stdin", () => {
  it.each(AGENTS)(
    "$name: run() gives the agent the prompt on stdin, not in its command",
    async ({ bin, make }) => {
      const execs: { command: string; stdin: string | undefined }[] = [];
      const sandbox = createBindMountSandboxProvider({
        name: "recording",
        create: async (options): Promise<BindMountSandboxHandle> => ({
          worktreePath: options.worktreePath,
          exec: async (command, execOptions) => {
            execs.push({ command, stdin: execOptions?.stdin });
            return { stdout: "", stderr: "", exitCode: 0 };
          },
          copyFileIn: async () => undefined,
          copyFileOut: async () => undefined,
          close: async () => undefined,
        }),
      });

      await run({
        agent: make(),
        sandbox,
        cwd: repo,
        prompt: LARGE_PROMPT,
        branchStrategy: { type: "head" },
        logging: { type: "file", path: path.join(repo, `${bin}.log`) },
      });

      const agentExecs = execs.filter((e) => e.command.includes(`${bin} `));
      expect(agentExecs).toHaveLength(1);
      expect(agentExecs[0]?.command).not.toContain("Line 0:");
      expect(agentExecs[0]?.stdin).toBe(LARGE_PROMPT);
    },
  );
});

// A stand-in agent CLI that writes the argv and stdin it received to a file.
const RECORDER = `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(
  process.env.SANDCASTLE_RECORD,
  JSON.stringify({ argv: process.argv.slice(2), stdin: fs.readFileSync(0, "utf8") }),
);
`;

const Recorded = z.object({
  argv: z.array(z.string()),
  stdin: z.string(),
});

describe.skipIf(isWindows)("print prompt on stdin, through noSandbox()", () => {
  let binDir = "";

  beforeAll(() => {
    binDir = mkdtempSync(path.join(tmpdir(), "print-prompt-stdin-bin-"));
    for (const { bin } of AGENTS) {
      const file = path.join(binDir, bin);
      writeFileSync(file, RECORDER);
      chmodSync(file, 0o755);
    }
  });

  afterAll(() => {
    rmSync(binDir, { recursive: true, force: true });
  });

  it.each(AGENTS)(
    "$name: a prompt past the per-argument limit reaches the agent intact",
    async ({ bin, make }) => {
      const record = path.join(binDir, `${bin}.json`);
      await run({
        agent: make({
          PATH: `${binDir}${path.delimiter}${HOST_PATH}`,
          SANDCASTLE_RECORD: record,
        }),
        sandbox: noSandbox(),
        cwd: repo,
        prompt: LARGE_PROMPT,
        branchStrategy: { type: "head" },
        logging: { type: "file", path: path.join(repo, `${bin}.log`) },
      });

      const recorded = Recorded.parse(JSON.parse(readFileSync(record, "utf8")));
      expect(recorded.stdin).toBe(LARGE_PROMPT);
      expect(recorded.argv.join(" ")).not.toContain("Line 0:");
    },
  );
});
