import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SandboxProvider } from "@ai-hero/sandcastle";
import { createSandbox } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { setUpFakeEngine } from "./helpers/fakeEngine.js";
import type { FakeEngineWorld } from "./helpers/fakeEngine.js";
import { NATIVE_PROVIDERS, skipsHere } from "./helpers/nativeProviders.js";

// A streamed exec (`onLine`) ends a stdout line only at "\n", with one "\r"
// before it dropped: the JSONL rule an agent's stream follows (#1608). JSON
// allows U+2028 and U+2029 unescaped, so a frame may hold them, and a lone
// "\r" belongs to its line. Node's readline also ends lines at a lone "\r",
// and from Node 24 on at U+2028 and U+2029 too, which cut frames in two.
//
// Each command is a POSIX `printf`, so the cases skip Windows. Every provider
// gets the fake engine's repo (tests/helpers/fakeEngine.ts); docker() and
// podman() also run against its fake CLI, which runs an `exec` on the host.
// bwrap() and seatbelt() run where they're usable, as in their own suites.

const LS = String.fromCodePoint(0x20_28);
const PS = String.fromCodePoint(0x20_29);
const FRAME = JSON.stringify({ text: `line${LS}separator${PS}paragraph` });

/** `s` as a `printf` format: every non-ASCII byte in octal, quotes escaped. */
const printfFormat = (s: string): string =>
  [...Buffer.from(s)]
    .map((byte) =>
      byte > 0x7f || byte === 0x0d || byte === 0x0a
        ? `\\${byte.toString(8).padStart(3, "0")}`
        : String.fromCodePoint(byte),
    )
    .join("")
    .replaceAll("'", String.raw`'\''`);

const printfCommand = (s: string): string => `printf '${printfFormat(s)}'`;

const CASES: readonly {
  readonly name: string;
  readonly expected: readonly string[];
  readonly output: string;
}[] = [
  {
    name: "keeps a JSONL frame holding U+2028 and U+2029 as one line",
    output: `${FRAME}\nnext\n`,
    expected: [FRAME, "next"],
  },
  {
    name: String.raw`keeps a lone "\r" inside its line, and drops one before "\n"`,
    output: "a\rb\r\nc\n",
    expected: ["a\rb", "c"],
  },
  {
    name: "delivers a last line that has no trailing newline",
    output: "x\ny",
    expected: ["x", "y"],
  },
];

const providers: readonly {
  readonly name: string;
  readonly skip: boolean;
  readonly engine: "docker" | "podman";
  readonly make: () => SandboxProvider;
}[] = [
  {
    name: "noSandbox()",
    skip: false,
    engine: "docker",
    make: () => noSandbox(),
  },
  { name: "docker()", skip: false, engine: "docker", make: () => docker() },
  { name: "podman()", skip: false, engine: "podman", make: () => podman() },
  ...NATIVE_PROVIDERS.map((p) => ({
    name: p.name,
    skip: skipsHere(p),
    engine: "docker" as const,
    make: p.make,
  })),
];

describe.skipIf(process.platform === "win32").each(providers)(
  "$name streamed exec line endings",
  ({ skip, engine, make }) => {
    let world: FakeEngineWorld;

    beforeEach(() => {
      world = setUpFakeEngine(engine, "e2e-stream-lines-");
    });

    afterEach(() => {
      world.cleanup();
    });

    it.skipIf(skip).each(CASES)(
      "$name",
      async ({ output, expected }) => {
        const sandbox = await createSandbox({
          branch: "lines",
          cwd: world.repo,
          sandbox: make(),
        });
        try {
          const lines: string[] = [];
          const result = await sandbox.exec(printfCommand(output), {
            onLine: (line) => {
              lines.push(line);
            },
          });

          expect({ ...result, lines }).toMatchObject({
            exitCode: 0,
            stdout: expected.join("\n"),
            lines: [...expected],
          });
        } finally {
          await sandbox.close();
        }
      },
      30_000,
    );
  },
);
