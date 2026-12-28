import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AgentProvider, CodexConfig } from "@ai-hero/sandcastle/v1";
import { codex, createSandbox } from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

// codex()'s `config` and `approvalsReviewer`, through a real session, fresh
// (`codex exec`) and continuing another (`codex exec resume`). Each leaf of
// `config` reaches Codex as one `-c dotted.key=<TOML literal>`, and each
// override is applied here the way Codex applies it: the key split on `.`,
// the value parsed as TOML. The CLI is a stub that writes down its argv,
// installed the way npm installs an agent CLI (a `.cmd` shim on Windows).

const isWindows = process.platform === "win32";

const RECORD = `
require("node:fs").writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));
`;

const ARGV = z.array(z.string());
const SESSION = "0b6c1f0e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";

type Invocation = "fresh" | "continued";

/** The value of every `-c`, in order. */
const overridesIn = (argv: readonly string[]): string[] =>
  argv.flatMap((token, i) => {
    const next = argv[i + 1];
    return token === "-c" && next !== undefined ? [next] : [];
  });

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Apply `-c` overrides as Codex 0.173 does (codex-rs/config/src/overrides.rs):
 * split on the first `=`, split the key on `.` with no unquoting, parse the
 * value as TOML, and insert it at that path.
 */
const applyOverrides = (overrides: readonly string[]): unknown => {
  const root: Record<string, unknown> = {};
  for (const override of overrides) {
    const eq = override.indexOf("=");
    const segments = override.slice(0, eq).split(".");
    // Cloned: smol-toml's tables have no prototype, which toStrictEqual sees.
    const parsed: unknown = structuredClone(
      parseToml(`_x_ = ${override.slice(eq + 1)}`)._x_,
    );
    const last = segments.pop() ?? "";
    let table = root;
    for (const segment of segments) {
      const child = table[segment];
      const next = isTable(child) ? child : {};
      table[segment] = next;
      table = next;
    }
    table[last] = parsed;
  }
  return root;
};

const TRICKY = [
  `say "hi" and 'bye'`,
  "line one\nline two\r\n\ttabbed",
  "$(touch /tmp/pwned) `whoami` $HOME",
  "a; rm -rf / ; echo b && c || d",
  String.raw`back\slash \n not a newline`,
  "unicode: héllo ✓ \u0001 \u007F",
  "",
].join(" | ");

const CONFIG: CodexConfig = {
  developer_instructions: TRICKY,
  hide_agent_reasoning: true,
  show_raw_agent_reasoning: false,
  project_doc_max_bytes: 65_536,
  project_doc_fallback_filenames: ["AGENTS.md", 'it\'s "quoted".md'],
  mcp_servers: {
    docs: {
      command: "npx",
      args: ["-y", "@acme/docs-mcp", "--flag=$VALUE;"],
      env: { API_URL: "https://example.com/?a=1&b=2" },
      startup_timeout_sec: 12.5,
      enabled: true,
    },
    "my.server name": { command: "node", args: ["server.js"] },
  },
  shell_environment_policy: { inherit: "core", set: {} },
};

describe("v1 codex: config and approvalsReviewer reach the CLI", () => {
  let rootDir = "";
  let bin = "";

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "c-"));
    bin = await mkdtemp(path.join(tmpdir(), "b-"));
    await writeFile(path.join(bin, "stub.js"), RECORD);
    await (isWindows
      ? writeFile(
          path.join(bin, "codex.cmd"),
          `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
        )
      : writeFile(path.join(bin, "codex"), `#!/usr/bin/env node\n${RECORD}`, {
          mode: 0o755,
        }));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(bin, { recursive: true, force: true });
  });

  /** The argv `codex` gets in a session, fresh or continuing SESSION. */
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
                agent: "codex",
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
    "every -c parses as TOML back to the config (%s)",
    async (invocation) => {
      const argv = await argvOf(
        codex("gpt-5.4", { config: CONFIG }),
        invocation,
      );
      expect(applyOverrides(overridesIn(argv))).toStrictEqual(CONFIG);
    },
  );

  it("renders one -c per leaf, as dotted keys", async () => {
    const argv = await argvOf(
      codex("gpt-5.4", {
        config: {
          features: { web_search: true },
          mcp_servers: { docs: { command: "npx", args: ["a", "b"] } },
        },
      }),
    );
    expect(overridesIn(argv)).toStrictEqual([
      "features.web_search=true",
      'mcp_servers.docs.command="npx"',
      'mcp_servers.docs.args=["a", "b"]',
    ]);
  });

  it("puts only non-bare keys in an inline table, before their bare siblings", async () => {
    // Codex reads no quotes in a -c key, so `mcp_servers."my.srv"` can't be
    // written dotted. A later `-c mcp_servers={...}` would replace what an
    // earlier `-c mcp_servers.docs...` set, so the inline table goes first;
    // the dotted overrides after it merge in (checked on Codex 0.173.0).
    const argv = await argvOf(
      codex("gpt-5.4", {
        config: {
          mcp_servers: {
            docs: { command: "npx", env: { "A.B": "1", PLAIN: "2" } },
            "my.srv": { command: "node", args: ["s.js"] },
            other: { command: "y" },
          },
        },
      }),
    );
    expect(overridesIn(argv)).toStrictEqual([
      'mcp_servers={ "my.srv" = { command = "node", args = ["s.js"] } }',
      'mcp_servers.docs.command="npx"',
      'mcp_servers.docs.env={ "A.B" = "1" }',
      'mcp_servers.docs.env.PLAIN="2"',
      'mcp_servers.other.command="y"',
    ]);
  });

  const FROM_EXTRA_ARGS = ["-c", 'developer_instructions="from extraArgs"'];

  it.each<[Invocation, readonly string[]]>([
    ["fresh", FROM_EXTRA_ARGS],
    // `codex exec resume` reads the prompt from stdin only after a `-`.
    ["continued", [...FROM_EXTRA_ARGS, "-"]],
  ])(
    "config comes after Sandcastle's flags and before extraArgs (%s)",
    async (invocation, tail) => {
      const argv = await argvOf(
        codex("gpt-5.4", {
          effort: "high",
          config: { developer_instructions: "from config" },
          extraArgs: FROM_EXTRA_ARGS,
        }),
        invocation,
      );
      const configAt = argv.indexOf('developer_instructions="from config"');
      expect(argv[configAt - 1]).toBe("-c");
      expect(argv.indexOf('model_reasoning_effort="high"')).toBeLessThan(
        configAt,
      );
      expect(argv.indexOf("-m")).toBeLessThan(configAt);
      expect(argv.slice(configAt + 1)).toStrictEqual(tail);
    },
  );

  it.each<Invocation>(["fresh", "continued"])(
    "no config, or an empty one, leaves the argv unchanged (%s)",
    async (invocation) => {
      const before = await argvOf(codex("gpt-5.4"), invocation);
      const empty = await argvOf(codex("gpt-5.4", { config: {} }), invocation);
      const absent = await argvOf(
        codex("gpt-5.4", { config: undefined }),
        invocation,
      );
      expect([empty, absent]).toStrictEqual([before, before]);
    },
  );

  // Since Codex 0.145, `-a` is a top-level `codex` option that `exec`
  // rejects, and `exec resume` rejects `-s` too; `-c key=value` works on both.
  it.each<[Invocation, readonly string[]]>([
    ["fresh", ["exec"]],
    ["continued", ["exec", "resume", SESSION]],
  ])(
    'approvalsReviewer "auto_review" sets approval policy and sandbox through -c alone (%s)',
    async (invocation, verb) => {
      const argv = await argvOf(
        codex("gpt-5.4", { approvalsReviewer: "auto_review" }),
        invocation,
      );
      expect(argv.slice(0, verb.length)).toStrictEqual(verb);
      expect(overridesIn(argv)).toStrictEqual([
        'approval_policy="on-request"',
        'sandbox_mode="danger-full-access"',
        'approvals_reviewer="auto_review"',
      ]);
      for (const rejected of [
        "-a",
        "--ask-for-approval",
        "-s",
        "--sandbox",
        "--dangerously-bypass-approvals-and-sandbox",
      ]) {
        expect(argv).not.toContain(rejected);
      }
    },
  );
});

describe("v1 codex config: types", () => {
  it("rejects the keys Sandcastle sets, and unknown keys, at compile time", () => {
    // npm run typecheck fails if any of these lines stops being a type error.
    const rejected = [
      // @ts-expect-error -- set with codex(model).
      () => codex("gpt-5.4", { config: { model: "gpt-5.5" } }),
      // @ts-expect-error -- set with the effort option.
      () => codex("gpt-5.4", { config: { model_reasoning_effort: "high" } }),
      // @ts-expect-error -- Sandcastle sets the approval policy.
      () => codex("gpt-5.4", { config: { approval_policy: "never" } }),
      // @ts-expect-error -- Sandcastle sets the sandbox mode.
      () => codex("gpt-5.4", { config: { sandbox_mode: "read-only" } }),
      // @ts-expect-error -- set with the approvalsReviewer option.
      () => codex("gpt-5.4", { config: { approvals_reviewer: "user" } }),
      // @ts-expect-error -- a typo: the schema is strict.
      () => codex("gpt-5.4", { config: { developer_instruction: "x" } }),
    ];
    expect(rejected).toHaveLength(6);
    const accepted: CodexConfig = { developer_instructions: "x" };
    expect(accepted).toStrictEqual({ developer_instructions: "x" });
  });
});

describe("v1 codex config: the keys Sandcastle sets", () => {
  it.each<[string, Record<string, unknown>, RegExp]>([
    ["model", { model: "gpt-5.5" }, /`config\.model`.*`codex\(model\)`/u],
    [
      "model_reasoning_effort",
      { model_reasoning_effort: "high" },
      /`config\.model_reasoning_effort`.*`effort`/u,
    ],
    [
      "approval_policy",
      { approval_policy: "never" },
      /`config\.approval_policy`.*`approvalsReviewer`/u,
    ],
    [
      "sandbox_mode",
      { sandbox_mode: "read-only" },
      /`config\.sandbox_mode`.*`approvalsReviewer`/u,
    ],
    [
      "approvals_reviewer",
      { approvals_reviewer: "user" },
      /`config\.approvals_reviewer`.*`approvalsReviewer`/u,
    ],
  ])(
    "throws when the agent is made with config setting %s, naming the option to use",
    (_key, config, message) => {
      expect(() => codex("gpt-5.4", { config })).toThrow(message);
    },
  );
});
