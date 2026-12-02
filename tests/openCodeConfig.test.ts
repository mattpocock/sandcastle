import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OpenCodeConfig } from "@ai-hero/sandcastle";
import { opencode } from "@ai-hero/sandcastle";

// `config` on opencode(): the object reaches OpenCode as JSON in the
// OPENCODE_CONFIG_CONTENT environment variable, set on the print command
// only (each iteration, resume() and fork()), not on interactive(). OpenCode
// merges it over the repo's own opencode.json. The print command runs in a
// real POSIX shell against a fake `opencode` that prints what it received,
// so these don't run on Windows.

const MODEL = "opencode/big-pickle";
const SESSION = "ses_0b6c1f0e1d2a4c3b9e8f";

const config: OpenCodeConfig = {
  small_model: "opencode/small",
  agent: {
    build: { steps: 40, permission: { bash: { "git push *": "deny" } } },
  },
  permission: { edit: "allow", webfetch: "deny" },
  mcp: {
    docs: { type: "local", command: ["npx", "-y", "docs-mcp"], enabled: true },
  },
  instructions: ['Say "hi"; it\'s $(nothing) `here`\nnewline'],
};

const ENV_PRINTER = `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  content: process.env.OPENCODE_CONFIG_CONTENT ?? null,
  foo: process.env.FOO ?? null,
  argv: process.argv.slice(2),
}));
`;

interface Received {
  readonly content: string | null;
  readonly foo: string | null;
  readonly argv: readonly string[];
}

const isReceived = (value: unknown): value is Received =>
  typeof value === "object" &&
  value !== null &&
  "content" in value &&
  "argv" in value;

let binDir = "";

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "opencode-config-"));
  const file = path.join(binDir, "opencode");
  writeFileSync(file, ENV_PRINTER);
  chmodSync(file, 0o755);
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

/**
 * Run the agent's print command in `sh`, under the provider's env as a
 * sandbox would, and return what the fake opencode received.
 */
const received = (
  agent: ReturnType<typeof opencode>,
  resume?: { readonly session: string; readonly fork: boolean },
): Received => {
  const { command } = agent.buildPrintCommand({
    prompt: "Fix the bug.",
    dangerouslySkipPermissions: true,
    resumeSession: resume?.session,
    forkSession: resume?.fork,
  });
  const { OPENCODE_CONFIG_CONTENT: _ignored, ...hostEnv } = process.env;
  const result = spawnSync("sh", ["-c", command], {
    encoding: "utf8",
    env: {
      ...hostEnv,
      ...agent.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
  });
  const parsed: unknown = JSON.parse(result.stdout);
  if (!isReceived(parsed)) {
    throw new Error(`unexpected printer output: ${result.stdout}`);
  }
  return parsed;
};

const parsedContent = (r: Received): unknown =>
  r.content === null ? null : JSON.parse(r.content);

describe.skipIf(process.platform === "win32")("opencode({ config })", () => {
  it("passes the config as JSON in OPENCODE_CONFIG_CONTENT to the print command", () => {
    expect(parsedContent(received(opencode(MODEL, { config })))).toStrictEqual(
      config,
    );
  });

  it("passes it on resume() and fork() too", () => {
    const agent = opencode(MODEL, { config });
    for (const fork of [false, true]) {
      const r = received(agent, { session: SESSION, fork });
      expect(parsedContent(r)).toStrictEqual(config);
      expect(r.argv).toContain(SESSION);
    }
  });

  it("leaves the agent's argv unchanged", () => {
    expect(received(opencode(MODEL, { config })).argv).toStrictEqual(
      received(opencode(MODEL)).argv,
    );
  });

  it("keeps the provider's other env alongside it", () => {
    const r = received(opencode(MODEL, { config, env: { FOO: "bar" } }));
    expect(r.foo).toBe("bar");
    expect(parsedContent(r)).toStrictEqual(config);
  });

  it("sets no OPENCODE_CONFIG_CONTENT without config", () => {
    expect(received(opencode(MODEL)).content).toBeNull();
  });

  it("doesn't reach interactive(): neither the provider env nor its args", () => {
    const withConfig = opencode(MODEL, { config, env: { FOO: "bar" } });
    expect(withConfig.env).toStrictEqual({ FOO: "bar" });
    const args = { prompt: "Fix the bug.", dangerouslySkipPermissions: true };
    expect(withConfig.buildInteractiveArgs?.(args)).toStrictEqual(
      opencode(MODEL).buildInteractiveArgs?.(args),
    );
  });

  it("throws at construction when env also sets OPENCODE_CONFIG_CONTENT", () => {
    expect(() =>
      opencode(MODEL, {
        config,
        env: { OPENCODE_CONFIG_CONTENT: "{}" },
      }),
    ).toThrow(
      /config.*env\.OPENCODE_CONFIG_CONTENT|env\.OPENCODE_CONFIG_CONTENT.*config/su,
    );
  });

  it("accepts OPENCODE_CONFIG_CONTENT in env without config", () => {
    expect(
      received(opencode(MODEL, { env: { OPENCODE_CONFIG_CONTENT: "{}" } }))
        .content,
    ).toBe("{}");
  });

  it("types every key of OpenCode's config, strictly at the top level", () => {
    const accepted: OpenCodeConfig[] = [
      { shell: "/bin/bash", compaction: { auto: false } },
      { agent: { plan: { steps: 3, temperature: 0.1 } } },
      { permission: "allow" },
    ];
    const rejected = [
      // @ts-expect-error -- a typo: the top level is strict.
      () => opencode(MODEL, { config: { default_agnet: "build" } }),
      // @ts-expect-error -- steps is a number.
      () => opencode(MODEL, { config: { agent: { build: { steps: "40" } } } }),
      // @ts-expect-error -- not a permission action.
      () => opencode(MODEL, { config: { permission: { edit: "maybe" } } }),
    ];
    expect(accepted).toHaveLength(3);
    expect(rejected).toHaveLength(3);
  });
});

describe("opencode config: the keys Sandcastle sets", () => {
  it("rejects them at compile time", () => {
    // npm run typecheck fails if any of these lines stops being a type error.
    const rejected = [
      // @ts-expect-error -- set with opencode(model).
      () => opencode(MODEL, { config: { model: "anthropic/claude-sonnet-5" } }),
      // @ts-expect-error -- set with the agent option.
      () => opencode(MODEL, { config: { default_agent: "plan" } }),
    ];
    expect(rejected).toHaveLength(2);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    [
      "model",
      { model: "anthropic/claude-sonnet-5" },
      /`config\.model`.*`opencode\(model\)`/u,
    ],
    [
      "default_agent",
      { default_agent: "plan" },
      /`config\.default_agent`.*`agent`/u,
    ],
  ])(
    "throws at construction when config sets %s, naming the option to use",
    (_key, owned, message) => {
      expect(() => opencode(MODEL, { config: owned })).toThrow(message);
    },
  );
});
