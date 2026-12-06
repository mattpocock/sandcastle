import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AgentProvider } from "@ai-hero/sandcastle/v1";
import {
  codex,
  copilot,
  createSandbox,
  cursor,
  opencode,
  pi,
} from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

// Every v1 agent gets its prompt on stdin. On the command line, a prompt fails
// before the agent starts once it passes Linux's per-argument limit (128 KiB,
// `spawn E2BIG`, #968), and on Windows whenever it has a newline, since npm's
// `.cmd` shims run under cmd.exe (#1291). The agent CLIs here are stubs that
// write down the stdin they were given, installed the way npm installs an
// agent CLI: a `.cmd` shim on Windows, a bin script elsewhere. (claudeCode
// keeps stdin open for send(), so a stub that reads to the end can't stand in.)

const isWindows = process.platform === "win32";
const HOST_PATH = process.env["PATH"] ?? "";

const RECORD_STDIN = `
const fs = require("node:fs");
fs.writeFileSync("stdin.json", JSON.stringify({ argv: process.argv.slice(2), stdin: fs.readFileSync(0, "utf8") }));
`;

const BINS = ["claude", "codex", "pi", "agent", "opencode", "copilot"];

const installStubs = async (dir: string): Promise<void> => {
  await writeFile(path.join(dir, "stub.js"), RECORD_STDIN);
  await Promise.all(
    BINS.map(async (bin) =>
      isWindows
        ? writeFile(
            path.join(dir, `${bin}.cmd`),
            `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
          )
        : writeFile(
            path.join(dir, bin),
            `#!/usr/bin/env node\n${RECORD_STDIN}`,
            { mode: 0o755 },
          ),
    ),
  );
};

const Recorded = z.object({ argv: z.array(z.string()), stdin: z.string() });

/** A multi-line prompt past Linux's 128 KiB per-argument limit (~210 KB). */
const PROMPT = Array.from(
  { length: 4000 },
  (_, i) => `Line ${i}: fix "the bug" in it's & | ^ %PATH% $HOME.`,
).join("\n");

describe("v1 agents: the prompt on stdin", () => {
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

  it.each([
    { name: "cursor", agent: cursor("m") },
    { name: "opencode", agent: opencode("m") },
    { name: "copilot", agent: copilot("m") },
    // These already took it on stdin; they show the harness works.
    { name: "codex", agent: codex("m") },
    { name: "pi", agent: pi("m") },
  ])(
    "$name: a large multi-line prompt reaches the agent intact",
    async ({ agent }: { agent: AgentProvider }) => {
      const sandbox = await createSandbox({
        provider: host({ create: { rootDir } }),
        env: { PATH: `${bin}${path.delimiter}${HOST_PATH}` },
      });
      try {
        await sandbox.session({ agent, prompt: PROMPT });
        const recorded = Recorded.parse(
          JSON.parse(
            await readFile(
              path.join(sandbox.workingDirectory, "stdin.json"),
              "utf8",
            ),
          ),
        );
        expect(recorded.stdin).toBe(PROMPT);
        expect(recorded.argv.join(" ")).not.toContain("Line 0:");
      } finally {
        await sandbox.close();
      }
    },
  );
});
