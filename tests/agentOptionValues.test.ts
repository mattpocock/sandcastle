import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AgentProvider,
  CopilotOptions,
  VibeOptions,
} from "@ai-hero/sandcastle";
import { claudeCode, copilot, pi, vibe } from "@ai-hero/sandcastle";

// The value lists on agent options track what each CLI accepts: Claude Code
// 2.1.334's `--permission-mode`, pi 1.7.0's `--thinking`, Copilot 1.0.118's
// `--reasoning-effort` and Mistral Vibe 3.2.3's `--thinking`. Each command runs through a real POSIX shell against
// a fake agent CLI that prints the argv it received. The fakes are shebang
// scripts, so these don't run on Windows.

const ARGV_PRINTER = `#!/usr/bin/env node
process.stdout.write(JSON.stringify(process.argv.slice(2)));
`;

let binDir = "";

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "agent-option-values-"));
  for (const bin of ["claude", "pi", "copilot", "vibe"]) {
    const file = path.join(binDir, bin);
    writeFileSync(file, ARGV_PRINTER);
    chmodSync(file, 0o755);
  }
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

/** Run the provider's print command in `sh` and return the argv the agent got. */
const argvFor = (agent: AgentProvider): string[] => {
  const { command, stdin } = agent.buildPrintCommand({
    prompt: "Fix the bug.",
    dangerouslySkipPermissions: false,
  });
  const result = spawnSync("sh", ["-c", command], {
    input: stdin ?? "",
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
  });
  const parsed: unknown = JSON.parse(result.stdout);
  if (!Array.isArray(parsed)) {
    throw new TypeError(`unexpected printer output: ${result.stdout}`);
  }
  return parsed.map(String);
};

/** The value that follows `flag` in `argv`. */
const valueOf = (argv: readonly string[], flag: string): string | undefined => {
  const i = argv.indexOf(flag);
  return i === -1 ? undefined : argv[i + 1];
};

const COPILOT_EFFORTS: readonly NonNullable<CopilotOptions["effort"]>[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const VIBE_THINKING: readonly NonNullable<VibeOptions["thinking"]>[] = [
  "off",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

describe.skipIf(process.platform === "win32")("agent option values", () => {
  it('claudeCode: permissionMode "manual" is passed as --permission-mode manual', () => {
    const argv = argvFor(
      claudeCode("claude-haiku-5-5", { permissionMode: "manual" }),
    );
    expect(valueOf(argv, "--permission-mode")).toBe("manual");
  });

  it('pi: thinking "max" is passed as --thinking max', () => {
    const argv = argvFor(pi("anthropic/claude-haiku-5-5", { thinking: "max" }));
    expect(valueOf(argv, "--thinking")).toBe("max");
  });

  it.each(COPILOT_EFFORTS)(
    'copilot: effort "%s" is passed as --reasoning-effort',
    (effort) => {
      const argv = argvFor(copilot("claude-haiku-4.5", { effort }));
      expect(valueOf(argv, "--reasoning-effort")).toBe(effort);
      expect(argv).not.toContain("--effort");
    },
  );

  it.each(VIBE_THINKING)(
    'vibe: thinking "%s" is passed as --thinking',
    (thinking) => {
      const argv = argvFor(vibe("mistral-large-4-0", { thinking }));
      expect(valueOf(argv, "--thinking")).toBe(thinking);
    },
  );
});
