import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { afterAll, assert, beforeAll, describe, expect, it } from "vitest";
import type {
  AgentStreamEvent,
  Sandbox,
  SessionOptions,
} from "@ai-hero/sandcastle/v1";
import { createSandbox, Output } from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";
import { fakeAgent } from "@ai-hero/sandcastle/v1/testing";

// An agent can spread one reply over several messages (Claude Code's
// assistant messages, Pi's text deltas). A session reads all the text the
// agent streamed, in order, so a <tag>…</tag> split across messages is still
// found. Its events show each message as the agent sent it, and its final
// message is the agent's own result, else the last text it printed (#970).

/** Accepts any value as-is. */
const passthrough: StandardSchemaV1<unknown, unknown> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (value: unknown) => ({ value }),
  },
};

const claudeInit = JSON.stringify({
  type: "system",
  subtype: "init",
  session_id: "sess",
});

const claudeMessage = (text: string): string =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "text", text }] },
  });

const claudeResult = (result: string): string =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result,
  });

/** Claude Code lines: one assistant message per entry, then `result` if given. */
const claudeLines = (
  messages: readonly string[],
  result?: string,
): string[] => [
  claudeInit,
  ...messages.map((text) => claudeMessage(text)),
  ...(result === undefined ? [] : [claudeResult(result)]),
];

const piDelta = (delta: string): string =>
  JSON.stringify({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta },
  });

const piEnd = (text: string): string =>
  JSON.stringify({
    type: "agent_end",
    messages: [{ role: "assistant", content: [{ type: "text", text }] }],
  });

const splitHead = 'Here it is. <result>{"items":["alpha",';
const splitTail = '"beta"]}</result>';

describe("session output across messages (v1)", { timeout: 30_000 }, () => {
  let rootDir = "";
  let sandbox: Sandbox | undefined;

  beforeAll(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "sandcastle-v1-stream-"));
    sandbox = await createSandbox({
      provider: host({ create: { rootDir } }),
    });
  });

  afterAll(async () => {
    await sandbox?.close();
    await rm(rootDir, { recursive: true, force: true, maxRetries: 20 });
  });

  const opened = (): Sandbox => {
    assert.isDefined(sandbox);
    return sandbox;
  };

  /** Runs a session to its end, with every event it showed. */
  const play = async (options: SessionOptions) => {
    const spawned = await opened().spawnSession(options);
    const events: AgentStreamEvent[] = [];
    for await (const event of spawned.events) {
      events.push(event);
    }
    return { done: await spawned.wait(), events };
  };

  const texts = (events: readonly AgentStreamEvent[]): string[] =>
    events.flatMap((event) => (event.type === "text" ? [event.text] : []));

  it("Output.object parses JSON whose tag spans two messages", async () => {
    const done = await opened().session({
      agent: fakeAgent({
        lines: claudeLines([splitHead, splitTail], splitTail),
      }),
      prompt: "Answer inside <result> tags.",
      output: Output.object({ tag: "result", schema: passthrough }),
    });

    expect(done.output).toStrictEqual({ items: ["alpha", "beta"] });
  });

  it("Output.string reads a tag split across three messages", async () => {
    const last = "three</result>";
    const done = await opened().session({
      agent: fakeAgent({
        lines: claudeLines(["<result>one ", "two ", last], last),
      }),
      prompt: "Answer inside <result> tags.",
      output: Output.string({ tag: "result" }),
    });

    expect(done.output).toBe("one two three");
  });

  it("shows each message as one text event, in order", async () => {
    const { events } = await play({
      agent: fakeAgent({
        lines: claudeLines([splitHead, splitTail], splitTail),
      }),
      prompt: "Go.",
    });

    expect(texts(events)).toStrictEqual([splitHead, splitTail]);
  });

  it("has the agent's result as its final message", async () => {
    const done = await opened().session({
      agent: fakeAgent({ lines: claudeLines(["Working on it."], "All done.") }),
      prompt: "Go.",
    });

    expect(done.finalMessage).toBe("All done.");
  });

  it("has the last text printed as its final message when the agent reports no result", async () => {
    const done = await opened().session({
      agent: fakeAgent({ lines: claudeLines(["First.", "Second."]) }),
      prompt: "Go.",
    });

    expect(done.finalMessage).toBe("Second.");
  });

  it("reads output from text alone when the agent reports no result", async () => {
    const done = await opened().session({
      agent: fakeAgent({ lines: claudeLines([splitHead, splitTail]) }),
      prompt: "Answer inside <result> tags.",
      output: Output.object({ tag: "result", schema: passthrough }),
    });

    expect(done.output).toStrictEqual({ items: ["alpha", "beta"] });
  });

  it("keeps every message when the agent hangs after its closing tag", async () => {
    const last = "true}</result>";
    const done = await opened().session({
      agent: fakeAgent({
        lines: claudeLines(['<result>{"done":', last], last),
        hang: true,
      }),
      prompt: "Answer inside <result> tags.",
      output: Output.object({ tag: "result", schema: passthrough }),
      completionTimeoutSeconds: 0.2,
      idleTimeoutSeconds: 30,
    });

    expect({
      output: done.output,
      exitReason: done.exitReason,
    }).toStrictEqual({ output: { done: true }, exitReason: "closing-tag" });
  });

  it("shows a Pi reply delta by delta, and finds a tag split across deltas", async () => {
    const deltas = ["Sure. <res", 'ult>{"n":', "1}</result>"];
    const { done, events } = await play({
      agent: fakeAgent({
        format: "pi",
        lines: [
          ...deltas.map((delta) => piDelta(delta)),
          piEnd(deltas.join("")),
        ],
      }),
      prompt: "Answer inside <result> tags.",
      output: Output.object({ tag: "result", schema: passthrough }),
    });

    expect({
      texts: texts(events),
      output: done.output,
      finalMessage: done.finalMessage,
    }).toStrictEqual({
      texts: deltas,
      output: { n: 1 },
      finalMessage: deltas.join(""),
    });
  });
});
