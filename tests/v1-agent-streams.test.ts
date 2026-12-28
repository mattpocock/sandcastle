import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentProvider, AgentStreamEvent } from "@ai-hero/sandcastle/v1";
import {
  claudeCode,
  codex,
  copilot,
  cursor,
  opencode,
  pi,
} from "@ai-hero/sandcastle/v1";
import { jsonl, stubWorld } from "./helpers/agentStreamStub.js";

// What a v1 session reports from each agent's own stream: its final message,
// session id, usage, context window and the events `spawnSession` shows. The
// agent CLI is a stub printing a run in that agent's real format
// (tests/helpers/agentStreamStub.ts), so the supervisor parses it with the
// agent's real stream parser. Lines a parser doesn't use are in each stream
// too, to show they're skipped.

let world: Awaited<ReturnType<typeof stubWorld>>;

beforeEach(async () => {
  world = await stubWorld();
});

afterEach(async () => {
  await world.cleanup();
});

/** Runs `agent` on `stream`; returns its result and the events it showed. */
const run = async (agent: AgentProvider, stream: string) => {
  const stub = await world.open();
  await stub.stream(stream);
  const spawned = await stub.sandbox.spawnSession({ agent, prompt: "Go." });
  const events: AgentStreamEvent[] = [];
  for await (const event of spawned.events) {
    events.push(event);
  }
  return { result: await spawned.wait(), events };
};

/** A Claude Code `tool_use` block; `input` left out when not given. */
const claudeTool = (name: unknown, input?: Record<string, unknown>) => ({
  type: "tool_use",
  name,
  ...(input === undefined ? {} : { input }),
});

const bash = (args: string) => ({ type: "toolCall", name: "Bash", args });
const text = (said: string) => ({ type: "text", text: said });

describe("v1 agent streams: what a session reports", () => {
  it("claudeCode: joins adjacent text blocks and shows only allowlisted tool calls with their arg", async () => {
    const { result, events } = await run(
      claudeCode("m"),
      `not json\n${jsonl(
        { type: "system", subtype: "init", session_id: "claude-1" },
        {
          type: "assistant",
          message: {
            content: [
              { type: "text", text: "Look" },
              { type: "text", text: "ing." },
              { type: "thinking", thinking: "hidden" },
              claudeTool("Bash", { command: "ls" }),
              claudeTool("WebSearch", { query: "vitest" }),
              claudeTool("WebFetch", { url: "https://example.com" }),
              claudeTool("Agent", { description: "explore" }),
              claudeTool("Skill", { skill: "tdd" }),
              claudeTool("Read", { file_path: "a.ts" }),
              claudeTool("Bash", { command: 7 }),
              claudeTool("Bash"),
              claudeTool(3, { command: "ls" }),
            ],
            usage: {
              input_tokens: 5,
              cache_creation_input_tokens: 10,
              cache_read_input_tokens: 100,
              output_tokens: 1,
            },
          },
        },
        {
          type: "assistant",
          parent_tool_use_id: "sub",
          message: {
            content: [{ type: "text", text: "From a subagent." }],
            usage: { input_tokens: 9999 },
          },
        },
        { type: "result", subtype: "success", result: "All done." },
      )}`,
    );

    expect(result).toMatchObject({
      agent: "claude-code",
      sessionId: "claude-1",
      finalMessage: "All done.",
      contextWindow: { tokens: 115 },
    });
    expect(events).toStrictEqual([
      text("Looking."),
      bash("ls"),
      { type: "toolCall", name: "WebSearch", args: "vitest" },
      { type: "toolCall", name: "WebFetch", args: "https://example.com" },
      { type: "toolCall", name: "Agent", args: "explore" },
      { type: "toolCall", name: "Skill", args: "tdd" },
      text("From a subagent."),
    ]);
  });

  it("codex: the agent message is the final message, a command a Bash call, and usage splits off the cached input", async () => {
    const { result, events } = await run(
      codex("m"),
      jsonl(
        { type: "thread.started", thread_id: "codex-1" },
        { type: "turn.started" },
        {
          type: "item.started",
          item: { type: "command_execution", command: "npm test" },
        },
        {
          type: "item.completed",
          item: { type: "command_execution", command: "npm test" },
        },
        { type: "item.completed", item: { type: "reasoning", text: "hmm" } },
        {
          type: "item.completed",
          item: { type: "agent_message", text: "Tests pass." },
        },
        {
          type: "turn.completed",
          usage: {
            input_tokens: 1000,
            cached_input_tokens: 800,
            output_tokens: 50,
          },
        },
      ),
    );

    expect(result).toMatchObject({
      agent: "codex",
      sessionId: "codex-1",
      finalMessage: "Tests pass.",
      usage: {
        inputTokens: 200,
        cacheReadInputTokens: 800,
        cacheCreationInputTokens: 0,
        outputTokens: 50,
      },
    });
    expect(events).toStrictEqual([bash("npm test"), text("Tests pass.")]);
  });

  it("codex: a turn.completed without full usage reports none", async () => {
    const { result } = await run(
      codex("m"),
      jsonl(
        {
          type: "item.completed",
          item: { type: "agent_message", text: "Hi." },
        },
        { type: "turn.completed", usage: { input_tokens: 1 } },
      ),
    );

    expect(result.usage).toBeUndefined();
    expect(result.finalMessage).toBe("Hi.");
  });

  it("cursor: typed and function tool calls show by name, and the result is the final message", async () => {
    const started = (toolCall: Record<string, unknown>) => ({
      type: "tool_call",
      subtype: "started",
      tool_call: toolCall,
    });
    const { result, events } = await run(
      cursor("m"),
      jsonl(
        { type: "system", subtype: "init", session_id: "cursor-1" },
        started({ readToolCall: { args: { path: "a.ts" } } }),
        started({ writeToolCall: { args: { path: "b.ts" } } }),
        started({ editToolCall: { args: { path: "c.ts" } } }),
        started({ shellToolCall: { args: { command: "ls -la" } } }),
        started({ shellToolCall: { args: { command: 1 } } }),
        started({
          function: { name: "run", arguments: '{"command":"git status"}' },
        }),
        started({ function: { name: "grep", arguments: '{"pattern":"x"}' } }),
        started({ function: { name: "glob", arguments: "not json" } }),
        started({ function: { name: "noop" } }),
        started({ function: { arguments: "{}" } }),
        { type: "tool_call", subtype: "started" },
        {
          type: "tool_call",
          subtype: "completed",
          tool_call: { shellToolCall: { args: { command: "ls -la" } } },
        },
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Read them." }] },
        },
        { type: "result", subtype: "success", result: "Read them all." },
      ),
    );

    expect(result).toMatchObject({
      agent: "cursor",
      sessionId: "cursor-1",
      finalMessage: "Read them all.",
    });
    expect(result.usage).toBeUndefined();
    expect(events).toStrictEqual([
      { type: "toolCall", name: "Read", args: "a.ts" },
      { type: "toolCall", name: "Write", args: "b.ts" },
      { type: "toolCall", name: "Edit", args: "c.ts" },
      bash("ls -la"),
      bash("git status"),
      { type: "toolCall", name: "grep", args: '{"pattern":"x"}' },
      { type: "toolCall", name: "glob", args: "not json" },
      { type: "toolCall", name: "noop", args: "" },
      text("Read them."),
    ]);
  });

  it("opencode: the last text is the final message, completed tool calls show, and a step's tokens are the context window", async () => {
    const tool = (name: string, status: string, input?: unknown) => ({
      type: "tool_use",
      part: { type: "tool", tool: name, state: { status, input } },
    });
    const { result, events } = await run(
      opencode("m"),
      jsonl(
        {
          type: "step_start",
          sessionID: "ses_open1",
          part: { type: "step-start" },
        },
        tool("bash", "running", { command: "ls" }),
        tool("bash", "completed", { command: "ls" }),
        tool("webfetch", "completed", { url: "https://example.com" }),
        tool("task", "completed", { description: "explore" }),
        tool("read", "completed", { filePath: "a.ts" }),
        tool("bash", "completed", { command: ["not", "a", "string"] }),
        tool("bash", "completed"),
        { type: "tool_use", part: { type: "tool", tool: 1 } },
        { type: "text", part: { type: "text", text: "First." } },
        { type: "text", part: { type: "text", text: "Done." } },
        {
          type: "step_finish",
          part: { tokens: { input: 30, cache: { read: 60, write: 10 } } },
        },
      ),
    );

    expect(result).toMatchObject({
      agent: "opencode",
      sessionId: "ses_open1",
      finalMessage: "Done.",
      contextWindow: { tokens: 100 },
    });
    // OpenCode's own lowercase tool names, unlike the other agents' `Bash`.
    expect(events).toStrictEqual([
      { type: "toolCall", name: "bash", args: "ls" },
      { type: "toolCall", name: "webfetch", args: "https://example.com" },
      { type: "toolCall", name: "task", args: "explore" },
      { type: "toolCall", name: "read", args: '{"filePath":"a.ts"}' },
      {
        type: "toolCall",
        name: "bash",
        args: '{"command":["not","a","string"]}',
      },
      text("First."),
      text("Done."),
    ]);
  });

  it("copilot: deltas show as text, the last assistant message is the final message, and the checkpoint is the context window", async () => {
    const tool = (toolName: unknown, args?: unknown) => ({
      type: "tool.execution_start",
      data: { toolCallId: "t", toolName, arguments: args },
    });
    const { result, events } = await run(
      copilot("m"),
      jsonl(
        { type: "assistant.message_delta", data: { deltaContent: "Work" } },
        { type: "assistant.message_delta", data: { deltaContent: "ing." } },
        tool("bash", { command: "npm test" }),
        tool("WebFetch", { url: "https://example.com" }),
        tool("view", { path: "a.ts" }),
        tool("bash", { command: 1 }),
        tool("bash"),
        tool(5),
        { type: "assistant.message", data: { content: "Working." } },
        { type: "assistant.message", data: { content: "" } },
        { type: "assistant.message", data: { content: "Finished." } },
        {
          type: "session.usage_checkpoint",
          data: { accountingSnapshot: { lastCallInputTokens: 4242 } },
        },
        { type: "result", sessionId: "copilot-1", exitCode: 0 },
      ),
    );

    expect(result).toMatchObject({
      agent: "copilot",
      sessionId: "copilot-1",
      finalMessage: "Finished.",
      contextWindow: { tokens: 4242 },
    });
    expect(events).toStrictEqual([
      text("Work"),
      text("ing."),
      bash("npm test"),
      { type: "toolCall", name: "WebFetch", args: "https://example.com" },
    ]);
  });

  it("pi: the last assistant message of agent_end is the final message, and its last call's usage is reported", async () => {
    const tool = (toolName: unknown, args?: unknown) => ({
      type: "tool_execution_start",
      toolName,
      args,
    });
    const usage = (input: number) => ({
      input,
      output: 7,
      cacheRead: 300,
      cacheWrite: 20,
    });
    const { result, events } = await run(
      pi("m"),
      jsonl(
        { type: "session", id: "pi-1" },
        { type: "model_change" },
        {
          type: "message_update",
          assistantMessageEvent: { type: "thinking_delta", delta: "hmm" },
        },
        {
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", delta: "On it." },
        },
        tool("bash", { command: "ls" }),
        tool("WEBSEARCH", { query: "pi agent" }),
        tool("read", { path: "a.ts" }),
        tool("bash", { command: 3 }),
        tool("bash"),
        tool(9),
        { type: "message_end", message: { role: "user", usage: usage(1) } },
        {
          type: "message_end",
          message: { role: "assistant", usage: usage(50) },
        },
        {
          type: "message_end",
          message: { role: "assistant", usage: usage(80) },
        },
        {
          type: "agent_end",
          messages: [
            { role: "assistant", content: [{ type: "text", text: "Early." }] },
            {
              role: "assistant",
              content: [
                { type: "text", text: "All " },
                { type: "toolCall", name: "bash" },
                { type: "text", text: "done." },
              ],
              stopReason: "stop",
            },
            null,
            { role: "user", content: [{ type: "text", text: "Thanks." }] },
          ],
        },
      ),
    );

    expect(result).toMatchObject({
      agent: "pi",
      sessionId: "pi-1",
      finalMessage: "All done.",
      usage: {
        inputTokens: 80,
        outputTokens: 7,
        cacheReadInputTokens: 300,
        cacheCreationInputTokens: 20,
      },
      contextWindow: { tokens: 400 },
    });
    expect(events).toStrictEqual([
      text("On it."),
      bash("ls"),
      { type: "toolCall", name: "WebSearch", args: "pi agent" },
    ]);
  });

  it("pi: an agent_end with no assistant text leaves the last text as the final message", async () => {
    const { result } = await run(
      pi("m"),
      jsonl(
        {
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", delta: "Streamed." },
        },
        {
          type: "message_end",
          message: { role: "assistant", usage: { input: 1 } },
        },
        { type: "agent_end", messages: [{ role: "user", content: [] }] },
        {
          type: "agent_end",
          messages: [{ role: "assistant", content: [], stopReason: "stop" }],
        },
      ),
    );

    expect(result.finalMessage).toBe("Streamed.");
    expect(result.usage).toBeUndefined();
  });
});
