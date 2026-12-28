import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AgentProvider, ClaudeCodeConfig } from "@ai-hero/sandcastle/v1";
import { claudeCode, createSandbox } from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

// claudeCode()'s `config`, through a real session: the object reaches
// `claude --print` as one `--settings <JSON>`, Claude Code's "flag settings"
// layer, on a fresh session and on one that continues another. The CLI is a
// stub that writes down its argv, installed the way npm installs an agent CLI
// (a `.cmd` shim on Windows).

const isWindows = process.platform === "win32";

const RECORD = `
require("node:fs").writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));
`;

const ARGV = z.array(z.string());
const SESSION = "0b6c1f0e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";
// v1 keeps Claude Code's stdin open for send().
const STREAMING = ["--input-format", "stream-json", "--replay-user-messages"];

type Invocation = "fresh" | "continued";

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

describe("v1 claudeCode config", () => {
  let rootDir = "";
  let bin = "";

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "c-"));
    bin = await mkdtemp(path.join(tmpdir(), "b-"));
    await writeFile(path.join(bin, "stub.js"), RECORD);
    await (isWindows
      ? writeFile(
          path.join(bin, "claude.cmd"),
          `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
        )
      : writeFile(path.join(bin, "claude"), `#!/usr/bin/env node\n${RECORD}`, {
          mode: 0o755,
        }));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(bin, { recursive: true, force: true });
  });

  /** The argv `claude` gets in a session, fresh or continuing SESSION. */
  const argvOf = async (
    agent: AgentProvider,
    invocation: Invocation = "fresh",
  ): Promise<string[]> => {
    const sandbox = await createSandbox({
      provider: host({ create: { rootDir } }),
      env: { PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
    });
    try {
      await sandbox.session({
        agent,
        prompt: "Fix the bug.",
        ...(invocation === "continued"
          ? {
              continueSession: {
                agent: "claude-code",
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

  // cmd.exe, which runs npm's `.cmd` shims, can't pass a newline in an argument.
  it.skipIf(isWindows).each<Invocation>(["fresh", "continued"])(
    "the token after --settings parses as JSON equal to the config (%s)",
    async (invocation) => {
      const argv = await argvOf(
        claudeCode("claude-opus-5-5", { config: CONFIG }),
        invocation,
      );
      const parsed = settingsIn(argv).map((json): unknown => JSON.parse(json));
      expect(parsed).toStrictEqual([CONFIG]);
    },
  );

  const FROM_EXTRA_ARGS = ["--mcp-config", "mcp.json"];

  it.each<[Invocation, readonly string[]]>([
    ["fresh", []],
    ["continued", ["--resume", SESSION]],
  ])(
    "config comes after Sandcastle's flags and before extraArgs (%s)",
    async (invocation, sessionFlags) => {
      const argv = await argvOf(
        claudeCode("claude-opus-5-5", {
          maxTurns: 5,
          config: { includeCoAuthoredBy: false },
          extraArgs: FROM_EXTRA_ARGS,
        }),
        invocation,
      );
      expect(argv.slice(argv.indexOf("--max-turns"))).toStrictEqual([
        "--max-turns",
        "5",
        ...sessionFlags,
        "--settings",
        '{"includeCoAuthoredBy":false}',
        ...FROM_EXTRA_ARGS,
        ...STREAMING,
      ]);
      expect(argv.indexOf("--model")).toBeLessThan(argv.indexOf("--settings"));
    },
  );

  it.each<Invocation>(["fresh", "continued"])(
    "no config, or an empty one, leaves the argv unchanged (%s)",
    async (invocation) => {
      const before = await argvOf(claudeCode("claude-opus-5-5"), invocation);
      expect(before).not.toContain("--settings");
      const after = await Promise.all(
        [{}, undefined, { hooks: undefined }].map(async (config) =>
          argvOf(claudeCode("claude-opus-5-5", { config }), invocation),
        ),
      );
      expect(after).toStrictEqual([before, before, before]);
    },
  );
});

describe("v1 claudeCode config: types", () => {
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

  it("rejects the keys Sandcastle sets at compile time, despite the index signature", () => {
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
});

describe("v1 claudeCode config: the keys Sandcastle sets", () => {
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
    "throws when the agent is made with config setting %s, naming the option to use",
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
