import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AgentProvider, OpenCodeConfig } from "@ai-hero/sandcastle/v1";
import { createSandbox, opencode } from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

// opencode()'s `config`, through a real session: the object reaches OpenCode
// as JSON in the OPENCODE_CONFIG_CONTENT environment variable, on a fresh
// session and on one that continues another. OpenCode merges it over the
// repo's own opencode.json. The CLI is a stub that writes down what it
// received, installed the way npm installs an agent CLI (a `.cmd` shim on
// Windows).

const isWindows = process.platform === "win32";

const MODEL = "opencode/big-pickle";
const SESSION = "ses_0b6c1f0e1d2a4c3b9e8f";

const RECORD = `
require("node:fs").writeFileSync("received.json", JSON.stringify({
  content: process.env.OPENCODE_CONFIG_CONTENT ?? null,
  foo: process.env.FOO ?? null,
  argv: process.argv.slice(2),
}));
`;

const RECEIVED = z.object({
  content: z.string().nullable(),
  foo: z.string().nullable(),
  argv: z.array(z.string()),
});

type Received = z.infer<typeof RECEIVED>;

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

const parsedContent = (r: Received): unknown =>
  r.content === null ? null : JSON.parse(r.content);

describe("v1 opencode({ config })", () => {
  let rootDir = "";
  let bin = "";

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "c-"));
    bin = await mkdtemp(path.join(tmpdir(), "b-"));
    await writeFile(path.join(bin, "stub.js"), RECORD);
    await (isWindows
      ? writeFile(
          path.join(bin, "opencode.cmd"),
          `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
        )
      : writeFile(
          path.join(bin, "opencode"),
          `#!/usr/bin/env node\n${RECORD}`,
          {
            mode: 0o755,
          },
        ));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(bin, { recursive: true, force: true });
  });

  /** What `opencode` gets in a session, fresh or continuing SESSION. */
  const receivedBy = async (
    agent: AgentProvider,
    continued = false,
  ): Promise<Received> => {
    const sandbox = await createSandbox({
      provider: host({ create: { rootDir } }),
      env: { PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
    });
    try {
      await sandbox.session({
        agent,
        prompt: "Fix the bug.",
        ...(continued
          ? {
              continueSession: {
                agent: "opencode",
                sessionId: SESSION,
                workingDirectory: sandbox.workingDirectory,
              },
            }
          : {}),
      });
      return RECEIVED.parse(
        JSON.parse(
          await readFile(
            path.join(sandbox.workingDirectory, "received.json"),
            "utf8",
          ),
        ),
      );
    } finally {
      await sandbox.close();
    }
  };

  it("passes the config as JSON in OPENCODE_CONFIG_CONTENT", async () => {
    expect(
      parsedContent(await receivedBy(opencode(MODEL, { config }))),
    ).toStrictEqual(config);
  });

  it("passes it to a continued session too", async () => {
    const r = await receivedBy(opencode(MODEL, { config }), true);
    expect(parsedContent(r)).toStrictEqual(config);
    expect(r.argv).toContain(SESSION);
  });

  it("leaves the agent's argv unchanged", async () => {
    const withConfig = await receivedBy(opencode(MODEL, { config }));
    const without = await receivedBy(opencode(MODEL));
    expect(withConfig.argv).toStrictEqual(without.argv);
  });

  it("keeps the agent's other env alongside it", async () => {
    const r = await receivedBy(
      opencode(MODEL, { config, env: { FOO: "bar" } }),
    );
    expect(r.foo).toBe("bar");
    expect(parsedContent(r)).toStrictEqual(config);
  });

  it("sets no OPENCODE_CONFIG_CONTENT without config", async () => {
    const { content } = await receivedBy(opencode(MODEL));
    expect(content).toBeNull();
  });

  it("passes OPENCODE_CONFIG_CONTENT from the agent's env without config", async () => {
    const r = await receivedBy(
      opencode(MODEL, { env: { OPENCODE_CONFIG_CONTENT: "{}" } }),
    );
    expect(r.content).toBe("{}");
  });
});

describe("v1 opencode config: types", () => {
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

  it("rejects the keys Sandcastle sets at compile time", () => {
    // npm run typecheck fails if any of these lines stops being a type error.
    const rejected = [
      // @ts-expect-error -- set with opencode(model).
      () => opencode(MODEL, { config: { model: "anthropic/claude-sonnet-5" } }),
      // @ts-expect-error -- set with the agent option.
      () => opencode(MODEL, { config: { default_agent: "plan" } }),
    ];
    expect(rejected).toHaveLength(2);
  });
});

describe("v1 opencode config: the keys Sandcastle sets", () => {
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
    "throws when the agent is made with config setting %s, naming the option to use",
    (_key, owned, message) => {
      expect(() => opencode(MODEL, { config: owned })).toThrow(message);
    },
  );

  it("throws when the agent's env also sets OPENCODE_CONFIG_CONTENT, naming both", () => {
    expect(() =>
      opencode(MODEL, { config, env: { OPENCODE_CONFIG_CONTENT: "{}" } }),
    ).toThrow(
      /config.*env\.OPENCODE_CONFIG_CONTENT|env\.OPENCODE_CONFIG_CONTENT.*config/su,
    );
  });
});
