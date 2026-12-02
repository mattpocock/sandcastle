import { describe, expect, it } from "vitest";
import type { OpenCodeConfig } from "@ai-hero/sandcastle";
import { opencode } from "@ai-hero/sandcastle";

// `config` on opencode(): the object reaches OpenCode as JSON in the
// OPENCODE_CONFIG_CONTENT environment variable, which OpenCode merges over the
// repo's own opencode.json. It is provider env, so it applies to every
// invocation (each iteration, resume() and fork()).

const MODEL = "opencode/big-pickle";

const config: OpenCodeConfig = {
  default_agent: "build",
  agent: {
    build: { steps: 40, permission: { bash: { "git push *": "deny" } } },
  },
  permission: { edit: "allow", webfetch: "deny" },
  mcp: {
    docs: { type: "local", command: ["npx", "-y", "docs-mcp"], enabled: true },
  },
  instructions: ['Say "hi"; then $(nothing)\nnewline'],
};

/** The provider's OPENCODE_CONFIG_CONTENT, parsed as JSON. */
const configContent = (agent: ReturnType<typeof opencode>): unknown => {
  const content = agent.env["OPENCODE_CONFIG_CONTENT"];
  if (content === undefined) throw new Error("no OPENCODE_CONFIG_CONTENT");
  return JSON.parse(content);
};

describe("opencode({ config })", () => {
  it("passes the config as JSON in OPENCODE_CONFIG_CONTENT", () => {
    expect(configContent(opencode(MODEL, { config }))).toStrictEqual(config);
  });

  it("keeps the provider's other env alongside it", () => {
    const agent = opencode(MODEL, { config, env: { FOO: "bar" } });
    expect(agent.env["FOO"]).toBe("bar");
    expect(configContent(agent)).toStrictEqual(config);
  });

  it("sets no OPENCODE_CONFIG_CONTENT without config", () => {
    expect(opencode(MODEL).env).toStrictEqual({});
    expect(opencode(MODEL, { env: { FOO: "bar" } }).env).toStrictEqual({
      FOO: "bar",
    });
  });

  it("leaves the print command unchanged", () => {
    const build = (agent: ReturnType<typeof opencode>): string =>
      agent.buildPrintCommand({
        prompt: "Fix the bug.",
        dangerouslySkipPermissions: true,
      }).command;
    expect(build(opencode(MODEL, { config }))).toBe(build(opencode(MODEL)));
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
    const agent = opencode(MODEL, { env: { OPENCODE_CONFIG_CONTENT: "{}" } });
    expect(agent.env["OPENCODE_CONFIG_CONTENT"]).toBe("{}");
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
