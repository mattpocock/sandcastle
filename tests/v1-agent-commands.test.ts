import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentProvider, CodexConfig } from "@ai-hero/sandcastle/v1";
import {
  claudeCode,
  codex,
  copilot,
  cursor,
  opencode,
  pi,
} from "@ai-hero/sandcastle/v1";
import { jsonl, stubWorld } from "./helpers/agentStreamStub.js";

// The command line each v1 agent's options and `continueSession` give its
// CLI, through a real session: the supervisor rebuilds the agent inside the
// sandbox and runs its command, here a stub that writes down its argv
// (tests/helpers/agentStreamStub.ts). Then how codex()'s `config` is
// rendered as TOML `-c` overrides. extraArgs and the typed configs' order are
// in v1-agent-extra-args.test.ts and v1-agent-config.test.ts.

let world: Awaited<ReturnType<typeof stubWorld>>;

beforeEach(async () => {
  world = await stubWorld();
});

afterEach(async () => {
  await world.cleanup();
});

/** The argv `agent`'s CLI gets in a session. */
const argvOf = async (agent: AgentProvider): Promise<readonly string[]> => {
  const stub = await world.open();
  await stub.sandbox.session({ agent, prompt: "Go." });
  const [argv] = await stub.argv();
  return argv ?? [];
};

/** The values of every `-c` in `argv`, in order. */
const overrides = (argv: readonly string[]): string[] =>
  argv.flatMap((token, i) => {
    const next = argv[i + 1];
    return token === "-c" && next !== undefined ? [next] : [];
  });

describe("v1 agents: the command line their options give", () => {
  it("codex: bypasses approvals by default, and takes effort as a -c override", async () => {
    const plain = await argvOf(codex("gpt-5.4"));
    const effort = await argvOf(codex("gpt-5.4", { effort: "xhigh" }));

    expect(plain).toStrictEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "-m",
      "gpt-5.4",
    ]);
    expect(overrides(effort)).toStrictEqual(['model_reasoning_effort="xhigh"']);
  });

  it("codex: approvalsReviewer auto_review swaps the bypass for on-request approvals", async () => {
    const argv = await argvOf(
      codex("gpt-5.4", { approvalsReviewer: "auto_review" }),
    );

    expect(argv).not.toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(overrides(argv)).toStrictEqual([
      'approval_policy="on-request"',
      'sandbox_mode="danger-full-access"',
      'approvals_reviewer="auto_review"',
    ]);
  });

  it("codex: approvalsReviewer user keeps the bypass", async () => {
    const argv = await argvOf(codex("gpt-5.4", { approvalsReviewer: "user" }));

    expect(argv).toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(overrides(argv)).toStrictEqual([]);
  });

  it.each([
    {
      name: "cursor",
      agent: cursor("composer-2"),
      argv: [
        "--print",
        "--output-format",
        "stream-json",
        "--model",
        "composer-2",
        "--force",
      ],
    },
    {
      name: "copilot",
      agent: copilot("gpt-5.4", { effort: "high" }),
      argv: [
        "--output-format",
        "json",
        "--model",
        "gpt-5.4",
        "--allow-all-tools",
        "--reasoning-effort",
        "high",
      ],
    },
    {
      name: "opencode",
      agent: opencode("anthropic/claude", { variant: "max", agent: "plan" }),
      argv: [
        "run",
        "--format",
        "json",
        "--model",
        "anthropic/claude",
        "--variant",
        "max",
        "--agent",
        "plan",
        "--dangerously-skip-permissions",
      ],
    },
    {
      name: "pi",
      agent: pi("sonnet", { thinking: "off" }),
      argv: ["-p", "--mode", "json", "--model", "sonnet", "--thinking", "off"],
    },
  ])(
    "$name: its options and the session's skipped permissions",
    async ({ agent, argv }) => {
      await expect(argvOf(agent)).resolves.toStrictEqual(argv);
    },
  );

  it.each([
    { name: "copilot", agent: copilot("m"), absent: "--reasoning-effort" },
    { name: "opencode", agent: opencode("m"), absent: "--variant" },
    { name: "pi", agent: pi("m"), absent: "--thinking" },
  ])("$name: no flag for an option left out", async ({ agent, absent }) => {
    await expect(argvOf(agent)).resolves.not.toContain(absent);
  });
});

/** One line in each agent's format reporting session id `id`. */
const CONTINUED = [
  {
    agent: claudeCode("m"),
    line: { type: "system", subtype: "init", session_id: "c-1" },
    resumed: ["--resume", "c-1"],
  },
  {
    agent: codex("m"),
    line: { type: "thread.started", thread_id: "c-1" },
    resumed: ["exec", "resume", "c-1"],
  },
  {
    agent: cursor("m"),
    line: { type: "system", subtype: "init", session_id: "c-1" },
    resumed: ["--resume=c-1"],
  },
  {
    agent: opencode("m"),
    line: { type: "step_start", sessionID: "c-1" },
    resumed: ["--session", "c-1"],
  },
  {
    agent: copilot("m"),
    line: { type: "result", sessionId: "c-1" },
    resumed: ["--resume=c-1"],
  },
  {
    agent: pi("m"),
    line: { type: "session", id: "c-1" },
    resumed: ["--session", "c-1"],
  },
] as const;

/** Whether `argv` holds `part` as consecutive tokens. */
const holds = (
  argv: readonly string[] | undefined,
  part: readonly string[],
): boolean =>
  (argv ?? []).some((_, i, all) =>
    part.every((token, j) => all[i + j] === token),
  );

describe("v1 agents: continueSession resumes the agent's own session", () => {
  it.each(CONTINUED)("$agent.name", async ({ agent, line, resumed }) => {
    const stub = await world.open();
    await stub.stream(jsonl(line));
    const first = await stub.sandbox.session({ agent, prompt: "Start." });
    await stub.sandbox.session({
      agent,
      prompt: "More.",
      continueSession: first,
    });

    const [fresh, continued] = await stub.argv();
    expect(holds(fresh, resumed)).toBe(false);
    expect(holds(continued, resumed)).toBe(true);
    // Continuing never forks: v1 has no fork.
    expect(continued).not.toContain("--fork");
    expect(continued).not.toContain("--fork-session");
  });

  it("codex: a resumed session reads its prompt from stdin, given as `-`", async () => {
    const stub = await world.open();
    await stub.stream(jsonl({ type: "thread.started", thread_id: "c-2" }));
    const first = await stub.sandbox.session({
      agent: codex("m"),
      prompt: "A.",
    });
    await stub.sandbox.session({
      agent: codex("m", { extraArgs: ["--x"] }),
      prompt: "B.",
      continueSession: first,
    });

    const [fresh, continued] = await stub.argv();
    expect(fresh?.at(-1)).toBe("m");
    expect(continued?.slice(-2)).toStrictEqual(["--x", "-"]);
  });
});

describe("v1 agents: codex config as TOML -c overrides", () => {
  it("renders numbers, booleans, arrays and nested tables as TOML literals", async () => {
    const config: CodexConfig = {
      project_doc_max_bytes: 65_536,
      tool_output_token_limit: -1,
      hide_agent_reasoning: true,
      show_raw_agent_reasoning: false,
      project_doc_fallback_filenames: ["AGENTS.md", 'it\'s "q".md'],
      mcp_servers: {
        docs: { command: "npx", startup_timeout_sec: 12.5, args: [] },
      },
      skills: {
        config: [
          { enabled: true, name: "tdd" },
          { enabled: false, path: "/x" },
        ],
      },
      shell_environment_policy: { inherit: "core", set: {} },
    };

    expect(overrides(await argvOf(codex("m", { config })))).toStrictEqual([
      "project_doc_max_bytes=65536",
      "tool_output_token_limit=-1",
      "hide_agent_reasoning=true",
      "show_raw_agent_reasoning=false",
      String.raw`project_doc_fallback_filenames=["AGENTS.md", "it's \"q\".md"]`,
      'mcp_servers.docs.command="npx"',
      "mcp_servers.docs.startup_timeout_sec=12.5",
      "mcp_servers.docs.args=[]",
      'skills.config=[{ enabled = true, name = "tdd" }, { enabled = false, path = "/x" }]',
      'shell_environment_policy.inherit="core"',
      "shell_environment_policy.set={}",
    ]);
  });

  it("puts non-bare keys in one inline table ahead of their bare siblings, and escapes DEL", async () => {
    const config: CodexConfig = {
      mcp_servers: {
        docs: { command: "npx", env: { "A.B": "1\u007F", PLAIN: "2" } },
        "my.srv": { command: "node", env: {} },
      },
    };

    expect(overrides(await argvOf(codex("m", { config })))).toStrictEqual([
      'mcp_servers={ "my.srv" = { command = "node", env = {} } }',
      'mcp_servers.docs.command="npx"',
      String.raw`mcp_servers.docs.env={ "A.B" = "1\u007f" }`,
      'mcp_servers.docs.env.PLAIN="2"',
    ]);
  });

  it("drops keys set to undefined, and an empty config adds nothing", async () => {
    const config: CodexConfig = {
      developer_instructions: undefined,
      features: { web_search: undefined },
    };
    const argv = await argvOf(codex("m", { config }));

    expect(overrides(argv)).toStrictEqual(["features={}"]);
    expect(overrides(await argvOf(codex("m", { config: {} })))).toStrictEqual(
      [],
    );
  });
});
