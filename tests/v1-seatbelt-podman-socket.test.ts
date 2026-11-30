import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
import { seatbeltSkipsHere } from "./helpers/localAgents.js";
import { connectCommand } from "./helpers/localHost.js";

// v1's seatbelt() denies a container engine's sockets, Podman machines'
// included, by default and when create.unixSockets lists them. Runs on the
// real `sandbox-exec`, in the macOS CI job: a host listener at each place
// Podman keeps a machine's sockets, and one elsewhere.

/**
 * The per-user temp dir (`/var/folders/…/T`), Podman's default `TMPDIR`. Not
 * `os.tmpdir()`: the test run points `TMPDIR` at a private dir.
 */
const userTempDir = (): string =>
  execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], {
    encoding: "utf8",
  }).trim();

describe.skipIf(seatbeltSkipsHere())(
  "seatbelt() and Podman machines (v1)",
  () => {
    let state = "";
    const servers: ReturnType<typeof createServer>[] = [];
    /** What the test made, newest first: sockets, and the first dir each `mkdir` made. */
    const created: string[] = [];
    const originalState = process.env["XDG_STATE_HOME"];

    beforeEach(() => {
      state = realpathSync(mkdtempSync("/tmp/v1-sb-pm-"));
      process.env["XDG_STATE_HOME"] = state;
    });

    afterEach(async () => {
      await Promise.all(
        servers.splice(0).map(
          async (server) =>
            new Promise((resolve) => {
              server.close(resolve);
            }),
        ),
      );
      for (const p of created.splice(0)) {
        rmSync(p, { recursive: true, force: true });
      }
      process.env["XDG_STATE_HOME"] = originalState;
      rmSync(state, { recursive: true, force: true });
    });

    /** A host listener at `socketPath`, its dir made if missing; the path. */
    const listenAt = async (socketPath: string): Promise<string> => {
      const madeDir = mkdirSync(path.dirname(socketPath), {
        recursive: true,
      });
      if (madeDir !== undefined) {
        created.unshift(madeDir);
      }
      created.unshift(socketPath);
      const server = createServer((socket) => {
        socket.end();
      });
      await new Promise<void>((resolve) => {
        server.listen(socketPath, resolve);
      });
      servers.push(server);
      return socketPath;
    };

    // Short names: a socket path must fit macOS's 104 bytes.
    const name = `v1-${String(process.pid)}.sock`;

    /** A listener at each place Podman keeps a machine's sockets. */
    const podmanSockets = async (): Promise<string[]> => {
      const machines = path.join(
        homedir(),
        ".local/share/containers/podman/machine",
      );
      return Promise.all(
        [
          path.join(machines, name),
          path.join(machines, "qemu", name),
          path.join(machines, "applehv", name),
          path.join(machines, "libkrun", name),
          path.join(userTempDir(), "podman", name),
          path.join("/tmp/podman", name),
        ].map(async (p) => listenAt(p)),
      );
    };

    /** Exit codes of a connect() to each of `sockets`, from one sandbox listing `unixSockets`. */
    const connectCodes = async (
      unixSockets: readonly string[],
      sockets: readonly string[],
    ): Promise<number[]> => {
      await using sandbox = await createSandbox({
        provider: seatbelt({ create: { unixSockets } }),
      });
      const results = await Promise.all(
        sockets.map(async (socket) =>
          sandbox.exec({ command: connectCommand(socket), allowFailure: true }),
        ),
      );
      return results.map((r) => r.exitCode);
    };

    it("denies Podman's machine sockets by default", async () => {
      const sockets = await podmanSockets();

      const codes = await connectCodes([], sockets);

      expect(codes).toStrictEqual(sockets.map(() => 3));
    });

    it("keeps Podman's machine sockets denied, even when listed, but reaches one listed elsewhere", async () => {
      const sockets = await podmanSockets();
      const other = await listenAt(path.join("/tmp", `podman-${name}`));

      const codes = await connectCodes(
        [...sockets, other],
        [...sockets, other],
      );

      expect(codes).toStrictEqual([...sockets.map(() => 3), 0]);
    });
  },
);
