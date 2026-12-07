import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClaudeCodeConfig } from "@ai-hero/sandcastle";
import { claudeCode } from "@ai-hero/sandcastle";

// `config` on claudeCode(): the object reaches `claude --print` as one
// `--settings <JSON>`, Claude Code's "flag settings" layer. The print command
// runs through a real POSIX shell against a fake `claude` that prints its
// argv. The fake is a shebang script, so these don't run on Windows.

const ARGV_PRINTER = `#!/usr/bin/env node
process.stdout.write(JSON.stringify(process.argv.slice(2)));
`;

let binDir = "";

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "claude-config-"));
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

const CONFIG: ClaudeCodeConfig = {
  permissions: {
    allow: ["Bash(npm test:*)", "Read(./src/**)"],
    deny: ["Bash(curl:*)", "WebFetch"],
  },
  companyAnnouncements: [TRICKY, "https://example.com/?a=1&b=2"],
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

describe.skipIf(process.platform === "win32")("claudeCode config", () => {
  it.each<Invocation>(["fresh", "resume", "fork"])(
    "the token after --settings parses as JSON equal to the config (%s)",
    (invocation) => {
      const argv = argvOf(
        commandFor(
          claudeCode("claude-opus-4-8", { config: CONFIG }),
          invocation,
        ),
      );
      const parsed = settingsIn(argv).map((json): unknown => JSON.parse(json));
      expect(parsed).toStrictEqual([CONFIG]);
    },
  );

  const FROM_EXTRA_ARGS = ["--mcp-config", "mcp.json"];

  it.each<[Invocation, readonly string[]]>([
    ["fresh", []],
    ["resume", ["--resume", SESSION]],
    ["fork", ["--resume", SESSION, "--fork-session"]],
  ])(
    "config comes after Sandcastle's flags and before extraArgs (%s)",
    (invocation, sessionFlags) => {
      const argv = argvOf(
        commandFor(
          claudeCode("claude-opus-4-8", {
            maxTurns: 5,
            config: { includeCoAuthoredBy: false },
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
        '{"includeCoAuthoredBy":false}',
        ...FROM_EXTRA_ARGS,
      ]);
      expect(argv.indexOf("--model")).toBeLessThan(argv.indexOf("--settings"));
    },
  );

  it.each<Invocation>(["fresh", "resume", "fork"])(
    "no config, or an empty one, leaves the command unchanged (%s)",
    (invocation) => {
      const before = commandFor(claudeCode("claude-opus-4-8"), invocation);
      expect(before).not.toContain("--settings");
      const after = [{}, undefined, { hooks: undefined }].map((config) =>
        commandFor(claudeCode("claude-opus-4-8", { config }), invocation),
      );
      expect(after).toStrictEqual([before, before, before]);
    },
  );

  it("types known keys, and keeps upstream's index signature", () => {
    const rejected = [
      // @ts-expect-error -- permissions.deny is a list of rules.
      () => claudeCode("m", { config: { permissions: { deny: "Bash" } } }),
      // @ts-expect-error -- a known top-level key keeps its type.
      () => claudeCode("m", { config: { cleanupPeriodDays: "7" } }),
    ];
    expect(rejected).toHaveLength(2);
    // A key newer than the generated type still type-checks.
    const newer: ClaudeCodeConfig = { someFutureKey: true };
    expect(newer).toStrictEqual({ someFutureKey: true });
  });
});

describe("claudeCode config: the keys Sandcastle sets", () => {
  it("rejects them at compile time, despite the index signature", () => {
    // npm run typecheck fails if any of these lines stops being a type error.
    const rejected = [
      // @ts-expect-error -- set with claudeCode(model).
      () => claudeCode("m", { config: { model: "claude-haiku-5-5" } }),
      // @ts-expect-error -- set with the effort option.
      () => claudeCode("m", { config: { effortLevel: "high" } }),
      // @ts-expect-error -- set with the env option.
      () => claudeCode("m", { config: { env: { CI: "1" } } }),
      () =>
        claudeCode("m", {
          // @ts-expect-error -- set with the permissionMode option.
          config: { permissions: { defaultMode: "plan" } },
        }),
    ];
    expect(rejected).toHaveLength(4);
    // The rest of `permissions`, and its own index signature, still type-check.
    const accepted: ClaudeCodeConfig = {
      permissions: { deny: ["WebFetch"], additionalDirectories: ["/tmp"] },
      hooks: {},
    };
    expect(accepted.permissions?.deny).toStrictEqual(["WebFetch"]);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    [
      "model",
      { model: "claude-haiku-5-5" },
      /`config\.model`.*`claudeCode\(model\)`/u,
    ],
    [
      "effortLevel",
      { effortLevel: "high" },
      /`config\.effortLevel`.*`effort`/u,
    ],
    ["env", { env: { CI: "1" } }, /`config\.env`.*`env`/u],
    [
      "permissions.defaultMode",
      { permissions: { deny: ["Bash"], defaultMode: "plan" } },
      /`config\.permissions\.defaultMode`.*`permissionMode`/u,
    ],
  ])(
    "throws at construction when config sets %s, naming the option to use",
    (_key, config, message) => {
      expect(() => claudeCode("m", { config })).toThrow(message);
    },
  );

  it("accepts the owned keys set to undefined, and permissions without a mode", () => {
    expect(() =>
      claudeCode("m", {
        config: { model: undefined, permissions: { deny: ["Bash"] } },
      }),
    ).not.toThrow();
  });
});
