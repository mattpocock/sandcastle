import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeCode, codex } from "@ai-hero/sandcastle/v1";
import { jsonl, stubWorld } from "./helpers/agentStreamStub.js";

// How the session supervisor reads an agent's raw stdout: line by line by
// JSONL's rule (a line ends only at "\n", one "\r" before it dropped, and a
// last line needs no "\n"), and the bounded tail of it every result and
// failure carries as `outputTail`. The agent CLI is a stub that prints its
// stream byte for byte (tests/helpers/agentStreamStub.ts). U+2028, U+2029
// and a "\r" between JSON tokens are in v1-stream-lines.test.ts.

/** The most of the agent's output a session keeps as its tail. */
const TAIL_CHARS = 16 * 1024;

let world: Awaited<ReturnType<typeof stubWorld>>;

beforeEach(async () => {
  world = await stubWorld();
});

afterEach(async () => {
  await world.cleanup();
});

const agentMessage = (text: string) => ({
  type: "item.completed",
  item: { type: "agent_message", text },
});

/** A codex session whose agent prints `stream`. */
const codexSession = async (stream: string) => {
  const stub = await world.open();
  await stub.stream(stream);
  return stub.sandbox.session({ agent: codex("m"), prompt: "Go." });
};

describe("v1 agent output: lines", () => {
  it(String.raw`reads a stream with "\r\n" line endings`, async () => {
    const crlf = jsonl(
      { type: "system", subtype: "init", session_id: "s-crlf" },
      { type: "result", subtype: "success", result: "Windows." },
    ).replaceAll("\n", "\r\n");
    const stub = await world.open();
    await stub.stream(crlf);

    const done = await stub.sandbox.session({
      agent: claudeCode("m"),
      prompt: "Go.",
    });

    expect(done).toMatchObject({
      sessionId: "s-crlf",
      finalMessage: "Windows.",
    });
  });

  it("reads a last line that has no trailing newline", async () => {
    const done = await codexSession(
      `${jsonl({ type: "thread.started", thread_id: "s-last" })}${JSON.stringify(
        agentMessage("No newline."),
      )}`,
    );

    expect(done).toMatchObject({
      sessionId: "s-last",
      finalMessage: "No newline.",
    });
  });

  it(String.raw`keeps a lone "\r" inside its line, and drops one before "\n"`, async () => {
    const done = await codexSession("a\rb\r\nc\n");

    expect(done.outputTail).toBe("a\rb\nc\n");
  });

  it("keeps a character whole when it is the stream's last line", async () => {
    const done = await codexSession(JSON.stringify(agentMessage("héllo ✓ 😀")));

    expect(done.finalMessage).toBe("héllo ✓ 😀");
  });
});

describe("v1 agent output: the tail", () => {
  it("holds the whole output when it is short, stderr included", async () => {
    const stub = await world.open();
    await stub.stream(jsonl(agentMessage("Short.")));
    await stub.stderr("a warning\n");

    const done = await stub.sandbox.session({
      agent: codex("m"),
      prompt: "Go.",
    });

    expect(done.outputTail).toContain(JSON.stringify(agentMessage("Short.")));
    expect(done.outputTail).toContain("a warning\n");
  });

  it("keeps only the last 16 KiB of a long output, in whole lines", async () => {
    const noise = Array.from(
      { length: 400 },
      (_, i) => `noise ${String(i).padStart(3, "0")} ${"-".repeat(90)}\n`,
    ).join("");
    const last = JSON.stringify(agentMessage("Done."));

    const done = await codexSession(`${noise}${last}\n`);

    expect(done.finalMessage).toBe("Done.");
    expect(done.outputTail.length).toBeLessThanOrEqual(TAIL_CHARS);
    expect(done.outputTail.length).toBeGreaterThan(TAIL_CHARS - 200);
    expect(done.outputTail).toMatch(/^noise \d{3} -+\n/u);
    expect(done.outputTail).not.toContain("noise 000");
    expect(
      done.outputTail.endsWith(`noise 399 ${"-".repeat(90)}\n${last}\n`),
    ).toBe(true);
  });

  it("keeps the end of one line longer than the tail", async () => {
    const done = await codexSession(
      `${"a".repeat(20_000)}${"b".repeat(20_000)}`,
    );

    expect(done.outputTail).toBe(`${"b".repeat(TAIL_CHARS - 1)}\n`);
  });

  it("drops a line that no longer fits whole, on a failed session too", async () => {
    const stub = await world.open();
    await stub.stream(`${"x".repeat(30_000)}\nlast words\n`);

    await expect(
      stub.sandbox.session({
        agent: codex("m"),
        prompt: "Go.",
        env: { STUB_EXIT: "1" },
      }),
    ).rejects.toMatchObject({
      exitCode: 1,
      outputTail: "last words\n",
    });
  });
});
