import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { Server } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// The default seatbelt() profile denies a container engine's sockets, Podman
// machines' included. Runs on the real Seatbelt, in the macOS CI job: a host
// listener at each place Podman keeps a machine's sockets, and one elsewhere.

const SEATBELT = NATIVE_PROVIDERS.find((p) => p.name === "seatbelt()");
if (SEATBELT === undefined) {
  throw new Error("NATIVE_PROVIDERS has no seatbelt() entry");
}

/** `node -e` that connects to a Unix socket: exit 0 if it connects, 3 if not. */
const connectCommand = (socket: string): string =>
  `node -e 'require("net").connect(${JSON.stringify(socket)}).on("connect", () => process.exit(0)).on("error", () => process.exit(3))'`;

/**
 * The per-user temp dir (`/var/folders/…/T`), Podman's default `TMPDIR`. Not
 * `os.tmpdir()`: the test run points `TMPDIR` at a private dir.
 */
const userTempDir = (): string =>
  execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], {
    encoding: "utf8",
  }).trim();

describe.skipIf(skipsHere(SEATBELT))("seatbelt() and Podman machines", () => {
  let repo = "";
  const servers: Server[] = [];
  /** What the test made, newest first: sockets, and the first dir each `mkdir` made. */
  const created: string[] = [];

  beforeAll(() => {
    assertUsable(SEATBELT);
  });

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-podman-"));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(async (server) => {
        server.close();
        await once(server, "close");
      }),
    );
    for (const p of created.splice(0)) {
      rmSync(p, { recursive: true, force: true });
    }
    rmSync(repo, { recursive: true, force: true });
  });

  /** A host listener at `socketPath`, its dir made if missing; the path. */
  const listenAt = async (socketPath: string): Promise<string> => {
    const madeDir = mkdirSync(path.dirname(socketPath), { recursive: true });
    if (madeDir !== undefined) {
      created.unshift(madeDir);
    }
    created.unshift(socketPath);
    const server = createServer((socket) => {
      socket.end();
    });
    server.listen(socketPath);
    await once(server, "listening");
    servers.push(server);
    return socketPath;
  };

  /** Exit codes of a connect() to each of `sockets`, from one default sandbox. */
  const connectCodes = async (
    sockets: readonly string[],
  ): Promise<number[]> => {
    await using sandbox = await createSandbox({
      branch: "work",
      sandbox: seatbelt(),
      cwd: repo,
    });
    const results = await Promise.all(
      sockets.map(async (socket) => sandbox.exec(connectCommand(socket))),
    );
    return results.map((r) => r.exitCode);
  };

  // Short names: a socket path must fit macOS's 104 bytes.
  const name = `sc-${String(process.pid)}.sock`;

  it("denies the sockets in a Podman machine's data dir, for every provider", async () => {
    const machines = path.join(
      homedir(),
      ".local/share/containers/podman/machine",
    );
    const sockets = await Promise.all(
      [
        path.join(machines, name),
        path.join(machines, "qemu", name),
        path.join(machines, "applehv", name),
        path.join(machines, "libkrun", name),
      ].map(async (p) => listenAt(p)),
    );

    const codes = await connectCodes(sockets);

    expect(codes).toStrictEqual([3, 3, 3, 3]);
  });

  it("denies the sockets in Podman's runtime dir, under TMPDIR or /tmp", async () => {
    const sockets = [
      await listenAt(path.join(userTempDir(), "podman", name)),
      await listenAt(path.join("/tmp/podman", name)),
    ];

    const codes = await connectCodes(sockets);

    expect(codes).toStrictEqual([3, 3]);
  });

  it("still reaches a host socket outside the container-engine dirs", async () => {
    const sockets = [
      await listenAt(path.join(userTempDir(), `podman-${name}`)),
      await listenAt(path.join("/tmp", name)),
    ];

    const codes = await connectCodes(sockets);

    expect(codes).toStrictEqual([0, 0]);
  });
});
