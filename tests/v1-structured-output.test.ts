import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { afterAll, assert, beforeAll, describe, expect, it } from "vitest";
import type { Sandbox } from "@ai-hero/sandcastle/v1";
import {
  createSandbox,
  Output,
  StructuredOutputError,
} from "@ai-hero/sandcastle/v1";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";
import { fakeAgent } from "@ai-hero/sandcastle/v1/testing";

// A session with `output` reads the agent's text for the last <tag>…</tag>.
// Output.object JSON-parses it (inside an optional Markdown fence) and
// validates it against a Standard Schema on the host; Output.string trims
// it. When it can't, the session rejects with a StructuredOutputError
// carrying the session's name, the tag, the raw match, the cause and the
// agent's session id. Each case runs a fake Claude Code through the real
// session supervisor and stream parser in a host() sandbox.

const SESSION_ID = "sess-structured";

/** Accepts any value as-is. */
const passthrough: StandardSchemaV1<unknown, unknown> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (value: unknown) => ({ value }),
  },
};

/** Accepts objects only. */
const objectsOnly: StandardSchemaV1<unknown, unknown> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (value: unknown) =>
      typeof value === "object" && value !== null
        ? { value }
        : { issues: [{ message: "Expected an object" }] },
  },
};

/** Validates asynchronously, accepting any value. */
const asyncPassthrough: StandardSchemaV1<unknown, unknown> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: async (value: unknown) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 1);
      });
      return { value };
    },
  },
};

/** Rejects every value with `message`. */
const alwaysFail = (message: string): StandardSchemaV1<unknown, never> => ({
  "~standard": {
    version: 1,
    vendor: "test",
    validate: () => ({ issues: [{ message }] }),
  },
});

/** Claude Code stream lines for one assistant reply, repeated as its result. */
const replying = (reply: string): string[] =>
  [
    { type: "system", subtype: "init", session_id: SESSION_ID },
    {
      type: "assistant",
      message: { content: [{ type: "text", text: reply }] },
    },
    { type: "result", subtype: "success", is_error: false, result: reply },
  ].map((event) => JSON.stringify(event));

describe("session structured output (v1)", { timeout: 30_000 }, () => {
  let rootDir = "";
  let sandbox: Sandbox | undefined;

  beforeAll(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "sandcastle-v1-output-"));
    sandbox = await createSandbox({
      provider: host({ create: { rootDir } }),
    });
  });

  afterAll(async () => {
    await sandbox?.close();
    await rm(rootDir, { recursive: true, force: true, maxRetries: 20 });
  });

  // A name stays taken a little past its session's end, so each gets its own.
  let count = 0;
  const nextName = (kind: string): string => {
    count += 1;
    return `${kind}-${count}`;
  };

  const opened = (): Sandbox => {
    assert.isDefined(sandbox);
    return sandbox;
  };

  const runObject = async (
    reply: string,
    schema: StandardSchemaV1<unknown, unknown> = passthrough,
  ): Promise<unknown> => {
    const done = await opened().session({
      name: nextName("object"),
      agent: fakeAgent({ lines: replying(reply) }),
      prompt: "Answer inside <result> tags.",
      output: Output.object({ tag: "result", schema }),
    });
    return done.output;
  };

  const runString = async (reply: string): Promise<string> => {
    const done = await opened().session({
      name: nextName("string"),
      agent: fakeAgent({ lines: replying(reply) }),
      prompt: "Summarise inside <summary> tags.",
      output: Output.string({ tag: "summary" }),
    });
    return done.output;
  };

  /** The StructuredOutputError `promise` rejects with. */
  const rejectionOf = async (
    promise: Promise<unknown>,
  ): Promise<StructuredOutputError> => {
    try {
      await promise;
    } catch (error) {
      assert.instanceOf(error, StructuredOutputError);
      return error;
    }
    return expect.unreachable("the session should have rejected");
  };

  describe("Output.object", () => {
    it("parses the JSON inside the tag", async () => {
      await expect(
        runObject('Done. <result>{"answer": 42}</result>'),
      ).resolves.toStrictEqual({ answer: 42 });
    });

    it("uses the last occurrence of the tag", async () => {
      await expect(
        runObject('<result>{"v": 1}</result> then <result>{"v": 2}</result>'),
      ).resolves.toStrictEqual({ v: 2 });
    });

    it("unwraps a ```json fence inside the tag", async () => {
      await expect(
        runObject('<result>\n```json\n{"fenced": true}\n```\n</result>'),
      ).resolves.toStrictEqual({ fenced: true });
    });

    it("unwraps a bare ``` fence inside the tag", async () => {
      await expect(
        runObject('<result>\n```\n{"bare": true}\n```\n</result>'),
      ).resolves.toStrictEqual({ bare: true });
    });

    it("ignores whitespace around the JSON", async () => {
      await expect(
        runObject('<result>  \n  {"a": 1}  \n  </result>'),
      ).resolves.toStrictEqual({ a: 1 });
    });

    it("parses nested objects and arrays", async () => {
      await expect(
        runObject(
          '<result>{"nested": {"deep": true}, "list": [1, 2, 3]}</result>',
        ),
      ).resolves.toStrictEqual({ nested: { deep: true }, list: [1, 2, 3] });
    });

    it("accepts a schema that validates asynchronously", async () => {
      await expect(
        runObject('<result>{"x": 99}</result>', asyncPassthrough),
      ).resolves.toStrictEqual({ x: 99 });
    });

    it("rejects a missing tag, with no raw match", async () => {
      const error = await rejectionOf(runObject("No structured output here."));
      expect({
        message: error.message,
        tag: error.tag,
        rawMatched: error.rawMatched,
      }).toStrictEqual({
        message: "Structured output tag <result> not found in agent output",
        tag: "result",
        rawMatched: undefined,
      });
    });

    it("rejects an opening tag with no closing tag", async () => {
      const error = await rejectionOf(runObject('<result>{"answer": 42}'));
      expect({
        message: error.message,
        rawMatched: error.rawMatched,
      }).toStrictEqual({
        message: "Structured output tag <result> not found in agent output",
        rawMatched: undefined,
      });
    });

    it("rejects invalid JSON, with the raw match", async () => {
      const error = await rejectionOf(runObject("<result>not json</result>"));
      expect({
        message: error.message,
        rawMatched: error.rawMatched,
      }).toStrictEqual({
        message: "Structured output tag <result> contains invalid JSON",
        rawMatched: "not json",
      });
    });

    it("rejects a schema failure, with the schema's issues as the cause", async () => {
      const error = await rejectionOf(
        runObject('<result>{"answer": 42}</result>', alwaysFail("bad")),
      );
      expect({
        message: error.message,
        rawMatched: error.rawMatched,
        cause: error.cause,
      }).toStrictEqual({
        message: "Structured output tag <result> failed schema validation",
        rawMatched: '{"answer": 42}',
        cause: [{ message: "bad" }],
      });
    });

    it("validates the parsed JSON against the schema", async () => {
      const error = await rejectionOf(
        runObject('<result>"not an object"</result>', objectsOnly),
      );
      expect(error.cause).toStrictEqual([{ message: "Expected an object" }]);
    });
  });

  describe("Output.string", () => {
    it("returns the tag's content, trimmed", async () => {
      await expect(
        runString("<summary>  The summary.  </summary>"),
      ).resolves.toBe("The summary.");
    });

    it("uses the last occurrence of the tag", async () => {
      await expect(
        runString("<summary>first</summary> <summary>second</summary>"),
      ).resolves.toBe("second");
    });

    it("keeps multiline content", async () => {
      await expect(
        runString("<summary>\n  line one\n  line two\n</summary>"),
      ).resolves.toBe("line one\n  line two");
    });

    it("does not parse JSON", async () => {
      await expect(runString('<summary>{"a": 1}</summary>')).resolves.toBe(
        '{"a": 1}',
      );
    });

    it("rejects a missing tag", async () => {
      const error = await rejectionOf(runString("nothing here"));
      expect({ message: error.message, tag: error.tag }).toStrictEqual({
        message: "Structured output tag <summary> not found in agent output",
        tag: "summary",
      });
    });
  });

  describe("StructuredOutputError", () => {
    it("is an Error tagged StructuredOutputError", async () => {
      const error = await rejectionOf(runObject("no tag"));
      expect({
        isError: error instanceof Error,
        tag: error._tag,
      }).toStrictEqual({ isError: true, tag: "StructuredOutputError" });
    });

    it("carries the session's name and the agent's session id, to continue it", async () => {
      const error = await rejectionOf(
        opened().session({
          name: "named-session",
          agent: fakeAgent({ lines: replying("no tag") }),
          prompt: "Answer inside <result> tags.",
          output: Output.object({ tag: "result", schema: passthrough }),
        }),
      );
      expect({
        sessionName: error.sessionName,
        sessionId: error.sessionId,
      }).toStrictEqual({
        sessionName: "named-session",
        sessionId: SESSION_ID,
      });
    });

    it("has no session id when the agent reports none", async () => {
      const error = await rejectionOf(
        opened().session({
          agent: fakeAgent({
            lines: [
              JSON.stringify({
                type: "result",
                subtype: "success",
                is_error: false,
                result: "no tag",
              }),
            ],
          }),
          prompt: "Answer inside <result> tags.",
          output: Output.object({ tag: "result", schema: passthrough }),
        }),
      );
      expect(error.sessionId).toBeUndefined();
    });
  });
});
