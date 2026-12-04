import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type {
  AgentProvider,
  ClaudeCodeConfig,
  CodexConfig,
  OpenCodeConfig,
} from "@ai-hero/sandcastle/v1";
import {
  claudeCode,
  codex,
  createSandbox,
  opencode,
} from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";

// v1's typed `config`, through a real session: it crosses into the sandbox,
// where the supervisor rebuilds the agent and runs its command. The CLI here
// is a stub that writes down its argv and OpenCode's configuration variable,
// installed the way npm installs an agent CLI (a `.cmd` shim on Windows).
// tests/codexConfig.test.ts and its siblings cover how each is rendered.

const isWindows = process.platform === "win32";

const RECORD = `
require("node:fs").writeFileSync("received.json", JSON.stringify({
  argv: process.argv.slice(2),
  content: process.env.OPENCODE_CONFIG_CONTENT,
}));
`;

const RECEIVED = z.object({
  argv: z.array(z.string()),
  content: z.string().optional(),
});

const installStubs = async (dir: string): Promise<void> => {
  await writeFile(path.join(dir, "stub.js"), RECORD);
  await Promise.all(
    ["claude", "codex", "opencode"].map(async (bin) =>
      isWindows
        ? writeFile(
            path.join(dir, `${bin}.cmd`),
            `@ECHO off\r\nnode "%~dp0\\stub.js" %*\r\n`,
          )
        : writeFile(path.join(dir, bin), `#!/usr/bin/env node\n${RECORD}`, {
            mode: 0o755,
          }),
    ),
  );
};

describe("v1 agents: config", () => {
  let rootDir = "";
  let bin = "";

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "c-"));
    bin = await mkdtemp(path.join(tmpdir(), "b-"));
    await installStubs(bin);
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(bin, { recursive: true, force: true });
  });

  /** What the agent's CLI gets in a session. */
  const receivedBy = async (agent: AgentProvider) => {
    const sandbox = await createSandbox({
      provider: host({ create: { rootDir } }),
      env: { PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
    });
    try {
      await sandbox.session({
        agent,
        prompt: "Fix the bug.",
        env: { OPENCODE_CONFIG_CONTENT: "{}" },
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

  it("claudeCode gets it as --settings JSON, before extraArgs", async () => {
    const config: ClaudeCodeConfig = {
      permissions: { deny: ["Bash(git push:*)"] },
      includeCoAuthoredBy: false,
    };
    const { argv } = await receivedBy(
      claudeCode("m", { config, extraArgs: ["--extra"] }),
    );

    const at = argv.indexOf("--settings");
    expect(JSON.parse(String(argv[at + 1]))).toStrictEqual(config);
    expect(argv[at + 2]).toBe("--extra");
  });

  it("codex gets a -c override per value, before extraArgs", async () => {
    const config: CodexConfig = {
      developer_instructions: `Say "hi", it's fine.`,
      mcp_servers: { docs: { command: "npx", args: ["-y", "docs-mcp"] } },
    };
    const { argv } = await receivedBy(
      codex("m", { config, extraArgs: ["--extra"] }),
    );

    expect(argv.slice(-7)).toStrictEqual([
      "-c",
      String.raw`developer_instructions="Say \"hi\", it's fine."`,
      "-c",
      'mcp_servers.docs.command="npx"',
      "-c",
      'mcp_servers.docs.args=["-y", "docs-mcp"]',
      "--extra",
    ]);
  });

  it("opencode gets it as OPENCODE_CONFIG_CONTENT, over the session's env", async () => {
    const config: OpenCodeConfig = {
      permission: { bash: { "git push *": "deny" } },
      instructions: [`it's "quoted"`],
    };
    const { content } = await receivedBy(opencode("m", { config }));

    expect(JSON.parse(String(content))).toStrictEqual(config);
  });
});

describe("v1 agents: config keys with an option of their own", () => {
  it("are type errors, and throw when the agent is made", () => {
    // @ts-expect-error set with codex(model)
    expect(() => codex("m", { config: { model: "n" } })).toThrow(
      /remove `config\.model`/u,
    );
    expect(() =>
      // @ts-expect-error set with `permissionMode`
      claudeCode("m", { config: { permissions: { defaultMode: "plan" } } }),
    ).toThrow(/`permissionMode` option/u);
    // @ts-expect-error set with `agent`
    expect(() => opencode("m", { config: { default_agent: "plan" } })).toThrow(
      /`agent` option/u,
    );
  });

  it("opencode's config and env.OPENCODE_CONFIG_CONTENT can't both be set", () => {
    expect(() =>
      opencode("m", { config: {}, env: { OPENCODE_CONFIG_CONTENT: "{}" } }),
    ).toThrow(/not both/u);
  });
});
