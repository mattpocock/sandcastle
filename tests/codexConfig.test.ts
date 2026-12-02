import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CodexConfig } from "@ai-hero/sandcastle";
import { codex } from "@ai-hero/sandcastle";

// `config` on codex(): each leaf of the object reaches `codex exec` as one
// `-c dotted.key=<TOML literal>`. The print command runs through a real POSIX
// shell against a fake `codex` that prints its argv, and each override is then
// applied the way Codex applies it: the key split on `.`, the value parsed as
// TOML. The fake is a shebang script, so these don't run on Windows.

const ARGV_PRINTER = `#!/usr/bin/env node
process.stdout.write(JSON.stringify(process.argv.slice(2)));
`;

let binDir = "";

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "codex-config-"));
  const file = path.join(binDir, "codex");
  writeFileSync(file, ARGV_PRINTER);
  chmodSync(file, 0o755);
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

const SESSION = "0b6c1f0e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";

type Invocation = "fresh" | "resume" | "fork";

const commandFor = (
  agent: ReturnType<typeof codex>,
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

/** Run the print command in `sh` and return the argv `codex` received. */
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

describe.skipIf(process.platform === "win32")("codex config", () => {
  it.each<Invocation>(["fresh", "resume", "fork"])(
    "every -c parses as TOML back to the config (%s)",
    (invocation) => {
      const argv = argvOf(
        commandFor(codex("gpt-5.4", { config: CONFIG }), invocation),
      );
      expect(applyOverrides(overridesIn(argv))).toStrictEqual(CONFIG);
    },
  );

  it("renders one -c per leaf, as dotted keys", () => {
    const argv = argvOf(
      commandFor(
        codex("gpt-5.4", {
          config: {
            features: { web_search: true },
            mcp_servers: { docs: { command: "npx", args: ["a", "b"] } },
          },
        }),
      ),
    );
    expect(overridesIn(argv)).toStrictEqual([
      "features.web_search=true",
      'mcp_servers.docs.command="npx"',
      'mcp_servers.docs.args=["a", "b"]',
    ]);
  });

  it("puts only non-bare keys in an inline table, before their bare siblings", () => {
    // Codex reads no quotes in a -c key, so `mcp_servers."my.srv"` can't be
    // written dotted. A later `-c mcp_servers={...}` would replace what an
    // earlier `-c mcp_servers.docs...` set, so the inline table goes first;
    // the dotted overrides after it merge in (checked on Codex 0.173.0).
    const argv = argvOf(
      commandFor(
        codex("gpt-5.4", {
          config: {
            mcp_servers: {
              docs: { command: "npx", env: { "A.B": "1", PLAIN: "2" } },
              "my.srv": { command: "node", args: ["s.js"] },
              other: { command: "y" },
            },
          },
        }),
      ),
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
    ["resume", [...FROM_EXTRA_ARGS, "-"]],
    ["fork", [...FROM_EXTRA_ARGS, "-"]],
  ])(
    "config comes after Sandcastle's flags and before extraArgs (%s)",
    (invocation, tail) => {
      const argv = argvOf(
        commandFor(
          codex("gpt-5.4", {
            effort: "high",
            config: { developer_instructions: "from config" },
            extraArgs: FROM_EXTRA_ARGS,
          }),
          invocation,
        ),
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

  it.each<Invocation>(["fresh", "resume", "fork"])(
    "no config, or an empty one, leaves the command unchanged (%s)",
    (invocation) => {
      const before = commandFor(codex("gpt-5.4"), invocation);
      expect(commandFor(codex("gpt-5.4", { config: {} }), invocation)).toBe(
        before,
      );
      expect(
        commandFor(codex("gpt-5.4", { config: undefined }), invocation),
      ).toBe(before);
    },
  );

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

describe("codex config: the keys Sandcastle sets", () => {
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
    "throws at construction when config sets %s, naming the option to use",
    (_key, config, message) => {
      expect(() => codex("gpt-5.4", { config })).toThrow(message);
    },
  );
});
