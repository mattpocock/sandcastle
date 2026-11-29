import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SandboxProvider } from "@ai-hero/sandcastle/v1";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { bwrap } from "@ai-hero/sandcastle/v1/sandboxes/bwrap";
import { host } from "@ai-hero/sandcastle/v1/sandboxes/host";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
import { fakeAgent, fakeSandbox } from "@ai-hero/sandcastle/v1/testing";
import { bwrapSkipsHere, seatbeltSkipsHere } from "./helpers/localAgents.js";

// Lines end only at "\n", with one "\r" before it dropped: the JSONL rule an
// agent's stream follows (#1608). JSON allows U+2028 and U+2029 unescaped
// inside a string, and a raw "\r" as whitespace between tokens. Node's
// readline also ends lines at a lone "\r", and from Node 24 on at U+2028 and
// U+2029, which cut frames in two. A session's lines cross several readers:
// the agent's stdout in the supervisor, the requests it gets, and the
// supervisor's replies as the provider's exec streams them back.

const LS = String.fromCodePoint(0x20_28);
const PS = String.fromCodePoint(0x20_29);
const TEXT = `line${LS}separator${PS}paragraph`;

/** Claude Code stream-json frames, with a raw "\r" between tokens. */
const FRAMES = [
  JSON.stringify({ type: "system", subtype: "init", session_id: "s-lines" }),
  `{"type":"assistant",\r"message":${JSON.stringify({
    content: [{ type: "text", text: TEXT }],
  })}}`,
  `{"type":"result",\r"is_error":false,"result":${JSON.stringify(TEXT)}}`,
];

const isWindows = process.platform === "win32";

/**
 * Where each test's folders go: /tmp, not the (long) per-user temp dir on
 * macOS, so the keeper's socket path fits. Windows has no /tmp.
 */
const TMP = isWindows ? tmpdir() : "/tmp";

const worlds: readonly {
  readonly name: string;
  readonly skip: boolean;
  readonly make: (rootDir: string) => SandboxProvider;
}[] = [
  {
    name: "fakeSandbox()",
    skip: isWindows,
    make: (rootDir) => fakeSandbox({ rootDir }),
  },
  {
    name: "host()",
    skip: false,
    make: (rootDir) => host({ create: { rootDir } }),
  },
  { name: "bwrap()", skip: bwrapSkipsHere(), make: () => bwrap() },
  { name: "seatbelt()", skip: seatbeltSkipsHere(), make: () => seatbelt() },
];

describe.each(worlds)("$name line endings (v1)", ({ skip, make }) => {
  let rootDir = "";

  beforeEach(async () => {
    rootDir = await realpath(await mkdtemp(path.join(TMP, "v1-sl-")));
    // bwrap() and seatbelt() keep their sandboxes' folders under it.
    vi.stubEnv("XDG_STATE_HOME", rootDir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(rootDir, { recursive: true, force: true, maxRetries: 20 });
  });

  it.skipIf(skip)(
    String.raw`a session's frames and prompt keep U+2028, U+2029 and a lone \r`,
    async () => {
      await using sandbox = await createSandbox({ provider: make(rootDir) });

      const done = await sandbox.session({
        agent: fakeAgent({ lines: FRAMES }),
        prompt: `Say ${TEXT}.`,
      });

      expect(done).toMatchObject({
        sessionId: "s-lines",
        exitReason: "completed",
        finalMessage: TEXT,
      });
    },
    60_000,
  );

  it.skipIf(skip)(
    "an exec's stdout keeps U+2028 and U+2029",
    async () => {
      await using sandbox = await createSandbox({ provider: make(rootDir) });

      const result = await sandbox.exec(
        String.raw`node -e 'process.stdout.write("a\u2028b\u2029c\n")'`,
      );

      expect(result.stdout).toBe(`a${LS}b${PS}c\n`);
    },
    60_000,
  );
});
