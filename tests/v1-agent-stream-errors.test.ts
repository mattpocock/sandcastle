import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";
import type { AgentProvider } from "@ai-hero/sandcastle/v1";
import {
  claudeCode,
  codex,
  copilot,
  cursor,
  opencode,
  pi,
  SessionFailedError,
} from "@ai-hero/sandcastle/v1";
import { jsonl, stubWorld } from "./helpers/agentStreamStub.js";

// How a v1 session ends when the agent reports trouble in its own stream:
// several agents print an error and still exit 0, so the session fails on
// the error line; others' error lines are only detail. And which session ids
// a session hands back. The agent CLI is a stub printing that agent's real
// format (tests/helpers/agentStreamStub.ts).

let world: Awaited<ReturnType<typeof stubWorld>>;

beforeEach(async () => {
  world = await stubWorld();
});

afterEach(async () => {
  await world.cleanup();
});

/** Runs `agent` on `stream`, the stub exiting with `exit`. */
const session = async (agent: AgentProvider, stream: string, exit = 0) => {
  const stub = await world.open();
  await stub.stream(stream);
  return stub.sandbox.session({
    agent,
    prompt: "Go.",
    env: { STUB_EXIT: String(exit) },
  });
};

/** The SessionFailedError `pending` rejects with. */
const failureOf = async (
  pending: Promise<unknown>,
): Promise<SessionFailedError> => {
  const error: unknown = await pending.then(
    () => undefined,
    (error_: unknown) => error_,
  );
  assert.instanceOf(error, SessionFailedError);
  return error;
};

const reported = (name: string, message: string) => ({
  _tag: "SessionFailedError",
  exitReason: "failed",
  exitCode: 0,
  message: `Session "session-1" failed: ${name} reported an error:\n${message}`,
});

describe("v1 agent streams: errors the agent reports and exits 0 after", () => {
  it.each([
    {
      name: "claude-code",
      agent: claudeCode("m"),
      line: {
        type: "result",
        is_error: true,
        result: "Credit balance is too low",
      },
      message: "Credit balance is too low",
    },
    {
      name: "codex",
      agent: codex("m"),
      line: { type: "turn.failed", error: { message: "stream disconnected" } },
      message: "stream disconnected",
    },
    {
      name: "codex",
      agent: codex("m"),
      line: { type: "turn.failed" },
      message: "codex turn failed",
    },
    {
      name: "opencode",
      agent: opencode("m"),
      line: {
        type: "error",
        error: { data: { message: "invalid x-api-key" } },
      },
      message: "invalid x-api-key",
    },
    {
      name: "copilot",
      agent: copilot("m"),
      line: { type: "error", message: "rate limited" },
      message: "rate limited",
    },
    {
      name: "copilot",
      agent: copilot("m"),
      line: { type: "agent_error", error: "quota exceeded" },
      message: "quota exceeded",
    },
    {
      name: "pi",
      agent: pi("m"),
      line: { type: "agent_error", error: { message: "401 Unauthorized" } },
      message: "401 Unauthorized",
    },
    {
      name: "pi",
      agent: pi("m"),
      line: {
        type: "agent_end",
        messages: [
          {
            role: "assistant",
            content: [],
            stopReason: "error",
            errorMessage: "Connection error.: other side closed",
          },
        ],
      },
      message: "Connection error.: other side closed",
    },
    {
      name: "pi",
      agent: pi("m"),
      line: {
        type: "agent_end",
        messages: [{ role: "assistant", content: [], stopReason: "error" }],
      },
      message: 'pi stopped with stopReason "error"',
    },
  ])(
    "$name fails the session on $line.type: $message",
    async ({ name, agent, line, message }) => {
      await expect(session(agent, jsonl(line))).rejects.toMatchObject(
        reported(name, message),
      );
    },
  );

  it.each([
    { name: "opencode", agent: opencode("m"), line: { type: "error" } },
    { name: "pi", agent: pi("m"), line: { type: "error", error: {} } },
    { name: "copilot", agent: copilot("m"), line: { type: "error", error: 3 } },
  ])(
    "$name: an error line with no message in it is skipped",
    async ({ agent, line }) => {
      const done = await session(
        agent,
        jsonl(line, {
          type: "agent_end",
          messages: [
            { role: "assistant", content: [{ type: "text", text: "Ok." }] },
          ],
        }),
      );

      expect(done.exitReason).toBe("completed");
    },
  );

  it("the session id reported before the error stays on the failure, to continue from", async () => {
    await expect(
      session(
        codex("m"),
        jsonl(
          { type: "thread.started", thread_id: "codex-failed" },
          { type: "turn.failed", error: { message: "boom" } },
        ),
      ),
    ).rejects.toMatchObject({ sessionId: "codex-failed", agent: "codex" });
  });
});

describe("v1 agent streams: lines that don't fail the session by themselves", () => {
  it("claudeCode: an interrupted turn's error_during_execution is not a failure when the agent carries on", async () => {
    const done = await session(
      claudeCode("m"),
      jsonl(
        {
          type: "result",
          subtype: "error_during_execution",
          is_error: true,
          result: null,
          errors: ["Request was aborted.", 42],
        },
        { type: "result", subtype: "error_during_execution", is_error: true },
        { type: "result", subtype: "success", result: "Carried on." },
      ),
    );

    expect(done).toMatchObject({
      exitReason: "completed",
      finalMessage: "Carried on.",
    });
  });

  it("claudeCode: a session stopped at --max-turns fails with the agent's exit code", async () => {
    const failed = await failureOf(
      session(
        claudeCode("m", { maxTurns: 1 }),
        jsonl(
          { type: "system", subtype: "init", session_id: "claude-limit" },
          {
            type: "result",
            subtype: "error_max_turns",
            is_error: true,
            result: null,
            errors: ["Reached maximum number of turns (1)"],
          },
        ),
        1,
      ),
    );

    expect(failed).toMatchObject({
      exitReason: "failed",
      exitCode: 1,
      sessionId: "claude-limit",
    });
    expect(failed.message).toMatch(
      /^Session "session-1" failed: claude-code exited with code 1:\n[\s\S]*Reached maximum number of turns/u,
    );
  });

  it("claudeCode: a session stopped at --max-budget-usd fails the same way", async () => {
    await expect(
      session(
        claudeCode("m", { maxBudgetUsd: 0.01 }),
        jsonl({
          type: "result",
          subtype: "error_max_budget_usd",
          is_error: true,
          result: null,
          errors: ["Reached maximum budget ($0.01)"],
        }),
        1,
      ),
    ).rejects.toMatchObject({ exitReason: "failed", exitCode: 1 });
  });

  it("codex: an error event becomes the final message; a non-zero exit shows it", async () => {
    const failed = await failureOf(
      session(
        codex("m"),
        jsonl({ type: "error", message: "unexpected status 401 Unauthorized" }),
        1,
      ),
    );

    expect(failed.exitCode).toBe(1);
    expect(failed.message).toContain("unexpected status 401 Unauthorized");
  });

  it("codex: an error event the agent recovers from is not a failure, though it is the final message if nothing follows it", async () => {
    const done = await session(
      codex("m"),
      jsonl(
        {
          type: "item.completed",
          item: { type: "agent_message", text: "Done." },
        },
        { type: "error", error: { message: "Reconnecting... 1/5" } },
      ),
    );

    expect(done).toMatchObject({
      exitReason: "completed",
      finalMessage: "Reconnecting... 1/5",
    });
  });

  it("a non-zero exit with no error line shows the agent's last output, stderr included", async () => {
    const stub = await world.open();
    await stub.stream(jsonl({ type: "thread.started", thread_id: "t" }));
    await stub.stderr("Error: no API key\n");

    const failed = await failureOf(
      stub.sandbox.session({
        agent: codex("m"),
        prompt: "Go.",
        env: { STUB_EXIT: "3" },
      }),
    );

    expect(failed.exitCode).toBe(3);
    expect(failed.message).toMatch(
      /^Session "session-1" failed: codex exited with code 3:\n[\s\S]*Error: no API key/u,
    );
  });
});

/** One line in each agent's format reporting session id `id`. */
const SESSION_LINES = [
  {
    agent: claudeCode("m"),
    line: (id: string) => ({ type: "system", subtype: "init", session_id: id }),
  },
  {
    agent: cursor("m"),
    line: (id: string) => ({ type: "system", subtype: "init", session_id: id }),
  },
  {
    agent: codex("m"),
    line: (id: string) => ({ type: "thread.started", thread_id: id }),
  },
  {
    agent: opencode("m"),
    line: (id: string) => ({ type: "step_start", sessionID: id }),
  },
  {
    agent: copilot("m"),
    line: (id: string) => ({ type: "result", sessionId: id }),
  },
  { agent: pi("m"), line: (id: string) => ({ type: "session", id }) },
] as const;

describe("v1 agent streams: session ids", () => {
  it.each(SESSION_LINES)(
    "$agent.name: a plain id is handed back; one that isn't a plain file name is dropped",
    async ({ agent, line }) => {
      const plain = await session(agent, jsonl(line("3f2a-b_9.c")));
      const unusable = await session(
        agent,
        jsonl(line("3f2a-b_9.c"), line("../a")),
      );

      expect(plain.sessionId).toBe("3f2a-b_9.c");
      expect(unusable.sessionId).toBeUndefined();
    },
  );

  it.each([
    {
      agent: claudeCode("m"),
      line: { type: "system", subtype: "init", session_id: 7 },
    },
    { agent: pi("m"), line: { type: "session", id: 7 } },
    { agent: codex("m"), line: { type: "thread.started" } },
    { agent: opencode("m"), line: { type: "step_start", sessionID: null } },
    { agent: copilot("m"), line: { type: "result", exitCode: 0 } },
  ])(
    "$agent.name: a session id that isn't a string is not one",
    async ({ agent, line }) => {
      const done = await session(agent, jsonl(line));

      expect(done.sessionId).toBeUndefined();
    },
  );
});
