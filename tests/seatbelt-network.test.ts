import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// seatbelt({ network }). The value check runs on every OS, at construction.
// The rules run on the real Seatbelt, in the macOS CI job.

const SEATBELT = NATIVE_PROVIDERS.find((p) => p.name === "seatbelt()");
if (SEATBELT === undefined) {
  throw new Error("NATIVE_PROVIDERS has no seatbelt() entry");
}

/** `node -e` that connects to a TCP port on the host loopback: exit 0 if it connects, 3 if not. */
const connectCommand = (port: number): string =>
  `node -e 'require("net").connect(${String(port)}, "127.0.0.1").on("connect", () => process.exit(0)).on("error", () => process.exit(3))'`;

/** `node -e` that connects to a Unix socket: exit 0 if it connects, 3 if not. */
const connectSocketCommand = (socket: string): string =>
  `node -e 'require("net").connect(${JSON.stringify(socket)}).on("connect", () => process.exit(0)).on("error", () => process.exit(3))'`;

/** `node -e` that listens on a TCP port on the loopback: exit 0 if it can, 3 if not. */
const LISTEN =
  'node -e \'require("net").createServer().listen(0, "127.0.0.1", () => process.exit(0)).on("error", () => process.exit(3))\'';

/** A server that ends each connection, listening on a loopback port or a Unix socket. */
const listen = async (
  at: { port: 0 } | { socket: string },
): Promise<{ server: Server; port: number }> => {
  const server = createServer((socket) => {
    socket.end();
  });
  if ("socket" in at) {
    server.listen(at.socket);
  } else {
    server.listen(0, "127.0.0.1");
  }
  await once(server, "listening");
  const address = server.address();
  return {
    server,
    port: address !== null && typeof address === "object" ? address.port : 0,
  };
};

describe("seatbelt({ network }) values", () => {
  it("throws at construction, on every OS, for anything but host or none", () => {
    expect(() =>
      // @ts-expect-error the network is shared or none; JavaScript can pass anything
      seatbelt({ network: "bridge" }),
    ).toThrow(
      /^seatbelt\(\): network must be "host" or "none", got "bridge"$/u,
    );
    expect(() =>
      // @ts-expect-error the values are lowercase
      seatbelt({ network: "None" }),
    ).toThrow(/network must be "host" or "none"/u);
  });
});

describe.skipIf(skipsHere(SEATBELT))("seatbelt({ network })", () => {
  let repo = "";
  let scratch = "";

  beforeAll(() => {
    assertUsable(SEATBELT);
  });

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-net-"));
    // Short, so the socket path fits macOS's 104 bytes.
    scratch = mkdtempSync("/tmp/e2e-sb-net-");
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  });

  /** Exit codes of `commands`, run in one sandbox with `network`. */
  const exitCodes = async (
    network: "host" | "none" | undefined,
    commands: readonly string[],
  ): Promise<number[]> => {
    await using sandbox = await createSandbox({
      branch: "work",
      sandbox: seatbelt(network === undefined ? {} : { network }),
      cwd: repo,
    });
    // One at a time: a listener from one command can't race another.
    return await commands.reduce<Promise<number[]>>(
      async (earlier, command) => {
        const codes = await earlier;
        const { exitCode } = await sandbox.exec(command);
        return [...codes, exitCode];
      },
      Promise.resolve([]),
    );
  };

  it("shares the host network by default and with network: host, the host loopback included", async () => {
    const { server, port } = await listen({ port: 0 });
    try {
      const byDefault = await exitCodes(undefined, [
        connectCommand(port),
        LISTEN,
      ]);
      const host = await exitCodes("host", [connectCommand(port), LISTEN]);

      expect(byDefault).toStrictEqual([0, 0]);
      expect(host).toStrictEqual([0, 0]);
    } finally {
      server.close();
    }
  });

  it("with network: none, allows no IP traffic, not even to the host loopback, but still Unix sockets", async () => {
    const { server, port } = await listen({ port: 0 });
    const socketPath = path.join(scratch, "s.sock");
    const unix = await listen({ socket: socketPath });
    try {
      const results = await exitCodes("none", [
        connectCommand(port),
        LISTEN,
        connectSocketCommand(socketPath),
      ]);

      expect(results).toStrictEqual([3, 3, 0]);
    } finally {
      server.close();
      unix.server.close();
    }
  });
});
