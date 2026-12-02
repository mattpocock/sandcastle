import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClaudeCodeSettings } from "@ai-hero/sandcastle";
import { claudeCode } from "@ai-hero/sandcastle";

// `settings` on claudeCode(): the object reaches `claude --print` as one
// `--settings <JSON>`, Claude Code's "flag settings" layer. The print command
// runs through a real POSIX shell against a fake `claude` that prints its
// argv. The fake is a shebang script, so these don't run on Windows.

const ARGV_PRINTER = `#!/usr/bin/env node
process.stdout.write(JSON.stringify(process.argv.slice(2)));
`;

let binDir = "";

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "claude-settings-"));
  const file = path.join(binDir, "claude");
  writeFileSync(file, ARGV_PRINTER);
  chmodSync(file, 0o755);
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

const SESSION = "0b6c1f0e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";

type Invocation = "fresh" | "resume" | "fork";

const commandFor = (
  agent: ReturnType<typeof claudeCode>,
  invocation: Invocation = "fresh",
): string =>
  agent.buildPrintCommand({
    prompt: "Fix the bug.",
    dangerouslySkipPermissions: true,
    resumeSession: invocation === "fresh" ? undefined : SESSION,
    forkSession: invocation === "fork",
  }).command;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** Run the print command in `sh` and return the argv `claude` received. */
const argvOf = (command: string): string[] => {
  const result = spawnSync("sh", ["-c", command], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
  });
  const parsed: unknown = JSON.parse(result.stdout);
  if (!isStringArray(parsed)) {
    throw new Error(`unexpected printer output: ${result.stdout}`);
  }
  return parsed;
};

/** The value of every `--settings`, in order. */
const settingsIn = (argv: readonly string[]): string[] =>
  argv.flatMap((token, i) => {
    const next = argv[i + 1];
    return token === "--settings" && next !== undefined ? [next] : [];
  });

const TRICKY = [
  `say "hi" and 'bye'`,
  "line one\nline two\r\n\ttabbed",
  "$(touch /tmp/pwned) `whoami` $HOME",
  "a; rm -rf / ; echo b && c || d",
  "unicode: héllo ✓",
].join(" | ");

const SETTINGS: ClaudeCodeSettings = {
  permissions: {
    allow: ["Bash(npm test:*)", "Read(./src/**)"],
    deny: ["Bash(curl:*)", "WebFetch"],
  },
  env: { GREETING: TRICKY, API_URL: "https://example.com/?a=1&b=2" },
  hooks: {
    PostToolUse: [
      {
        matcher: "Edit|Write",
        hooks: [{ type: "command", command: "npx prettier --write . ; true" }],
      },
    ],
  },
  includeCoAuthoredBy: false,
  cleanupPeriodDays: 7,
};

describe.skipIf(process.platform === "win32")("claudeCode settings", () => {
  it.each<Invocation>(["fresh", "resume", "fork"])(
    "the token after --settings parses as JSON equal to the settings (%s)",
    (invocation) => {
      const argv = argvOf(
        commandFor(
          claudeCode("claude-opus-4-8", { settings: SETTINGS }),
          invocation,
        ),
      );
      const parsed = settingsIn(argv).map((json): unknown => JSON.parse(json));
      expect(parsed).toStrictEqual([SETTINGS]);
    },
  );

  const FROM_EXTRA_ARGS = ["--mcp-config", "mcp.json"];

  it.each<[Invocation, readonly string[]]>([
    ["fresh", []],
    ["resume", ["--resume", SESSION]],
    ["fork", ["--resume", SESSION, "--fork-session"]],
  ])(
    "settings come after Sandcastle's flags and before extraArgs (%s)",
    (invocation, sessionFlags) => {
      const argv = argvOf(
        commandFor(
          claudeCode("claude-opus-4-8", {
            maxTurns: 5,
            settings: { env: { A: "1" } },
            extraArgs: FROM_EXTRA_ARGS,
          }),
          invocation,
        ),
      );
      expect(argv.slice(argv.indexOf("--max-turns"))).toStrictEqual([
        "--max-turns",
        "5",
        ...sessionFlags,
        "--settings",
        '{"env":{"A":"1"}}',
        ...FROM_EXTRA_ARGS,
      ]);
      expect(argv.indexOf("--model")).toBeLessThan(argv.indexOf("--settings"));
    },
  );

  it.each<Invocation>(["fresh", "resume", "fork"])(
    "no settings, or empty ones, leave the command unchanged (%s)",
    (invocation) => {
      const before = commandFor(claudeCode("claude-opus-4-8"), invocation);
      expect(before).not.toContain("--settings");
      const after = [{}, undefined, { env: undefined }].map((settings) =>
        commandFor(claudeCode("claude-opus-4-8", { settings }), invocation),
      );
      expect(after).toStrictEqual([before, before, before]);
    },
  );

  it("types known keys, and keeps upstream's index signature", () => {
    const rejected = [
      // @ts-expect-error -- permissions.deny is a list of rules.
      () => claudeCode("m", { settings: { permissions: { deny: "Bash" } } }),
    ];
    expect(rejected).toHaveLength(1);
    // A key newer than the generated type still type-checks.
    const newer: ClaudeCodeSettings = { someFutureKey: true };
    expect(newer).toStrictEqual({ someFutureKey: true });
  });
});
