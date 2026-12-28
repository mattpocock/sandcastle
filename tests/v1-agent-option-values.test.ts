import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type {
  AgentProvider,
  CopilotAgentOptions,
} from "@ai-hero/sandcastle/v1";
import { claudeCode, copilot, createSandbox, pi } from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

// The value lists on v1's agent options track what each CLI accepts: Claude
// Code 2.1.334's `--permission-mode`, pi 1.7.0's `--thinking` and Copilot
// 1.0.118's `--reasoning-effort`. Each runs through a real session against a
// stub CLI that writes down its argv, installed the way npm installs an agent
// CLI (a `.cmd` shim on Windows).

const isWindows = process.platform === "win32";

const RECORD = `
require("node:fs").writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));
`;

const ARGV = z.array(z.string());

const COPILOT_EFFORTS: readonly NonNullable<CopilotAgentOptions["effort"]>[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** The value that follows `flag` in `argv`. */
const valueOf = (argv: readonly string[], flag: string): string | undefined => {
  const i = argv.indexOf(flag);
  return i === -1 ? undefined : argv[i + 1];
};

describe("v1 agent option values", () => {
  let rootDir = "";
  let bin = "";

  beforeAll(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "o-"));
    bin = await mkdtemp(path.join(tmpdir(), "b-"));
    await writeFile(path.join(bin, "stub.js"), RECORD);
    await Promise.all(
      ["claude", "pi", "copilot"].map(async (name) =>
        isWindows
          ? writeFile(
              path.join(bin, `${name}.cmd`),
              `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
            )
          : writeFile(path.join(bin, name), `#!/usr/bin/env node\n${RECORD}`, {
              mode: 0o755,
            }),
      ),
    );
  });

  afterAll(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(bin, { recursive: true, force: true });
  });

  /** The argv the agent's CLI gets in a session. */
  const argvOf = async (agent: AgentProvider): Promise<string[]> => {
    const sandbox = await createSandbox({
      provider: host({ create: { rootDir } }),
      env: { PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
    });
    try {
      await sandbox.session({ agent, prompt: "Fix the bug." });
      const written = await readFile(
        path.join(sandbox.workingDirectory, "argv.json"),
        "utf8",
      );
      return ARGV.parse(JSON.parse(written));
    } finally {
      await sandbox.close();
    }
  };

  it('claudeCode: permissionMode "manual" is passed as --permission-mode manual', async () => {
    const argv = await argvOf(
      claudeCode("claude-haiku-5-5", { permissionMode: "manual" }),
    );
    expect(valueOf(argv, "--permission-mode")).toBe("manual");
  });

  it('pi: thinking "max" is passed as --thinking max', async () => {
    const argv = await argvOf(
      pi("anthropic/claude-haiku-5-5", { thinking: "max" }),
    );
    expect(valueOf(argv, "--thinking")).toBe("max");
  });

  it.each(COPILOT_EFFORTS)(
    'copilot: effort "%s" is passed as --reasoning-effort',
    async (effort) => {
      const argv = await argvOf(copilot("claude-haiku-4.5", { effort }));
      expect(valueOf(argv, "--reasoning-effort")).toBe(effort);
      expect(argv).not.toContain("--effort");
    },
  );
});
