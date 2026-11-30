import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import type { Server } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox, reattachSandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
import { seatbeltSkipsHere } from "./helpers/localAgents.js";
import { connectCommand } from "./helpers/localHost.js";

// v1's seatbelt({ create: { unixSockets } }). The path check runs on every
// OS, at construction. The rules run on the real `sandbox-exec`, in the
// macOS CI job: a host listener on a Unix socket in a folder the sandbox
// can't see, and a real ssh-agent.

describe("seatbelt({ create: { unixSockets } }) paths (v1)", () => {
  it("throws at construction, on every OS, for a path that isn't absolute", () => {
    expect(() => seatbelt({ create: { unixSockets: ["agent.sock"] } })).toThrow(
      /^seatbelt\(\): create\.unixSockets must be absolute paths, got "agent\.sock"$/u,
    );
    expect(() => seatbelt({ create: { unixSockets: [""] } })).toThrow(
      /create\.unixSockets must be absolute paths/u,
    );
  });

  it("accepts absolute paths", () => {
    expect(() =>
      seatbelt({ create: { unixSockets: ["/tmp/agent.sock"] } }),
    ).not.toThrow(/unixSockets/u);
  });
});

/** A server on a Unix socket at `socketPath` that ends each connection. */
const listenAt = async (socketPath: string): Promise<Server> =>
  new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.end();
    });
    server.listen(socketPath, () => {
      resolve(server);
    });
  });

/** Starts an ssh-agent on `socketPath`; returns a function that stops it. */
const startSshAgent = (socketPath: string): (() => void) => {
  const out = execFileSync("ssh-agent", ["-a", socketPath, "-s"], {
    encoding: "utf8",
  });
  const pid = /SSH_AGENT_PID=(?<pid>\d+)/u.exec(out)?.groups?.["pid"];
  if (pid === undefined) {
    throw new Error(`ssh-agent printed no pid: ${out}`);
  }
  return () => {
    process.kill(Number(pid));
  };
};

/** A sandbox reattached by id, failing the test when it's gone. */
const reattachOrFail = async (sandboxId: string) => {
  const handle = await reattachSandbox({ provider: seatbelt(), sandboxId });
  if (handle === undefined) {
    throw new Error("the sandbox should still be there");
  }
  return handle;
};

/** The exit code of `command` in `sandbox`, failure allowed. */
const exitCodeOf = async (
  sandbox: { exec: Awaited<ReturnType<typeof reattachOrFail>>["exec"] },
  command: string,
): Promise<number> => {
  const { exitCode } = await sandbox.exec({ command, allowFailure: true });
  return exitCode;
};

const HAS_SSH_AGENT =
  process.platform === "darwin" &&
  spawnSync("ssh-agent", ["-h"], { stdio: "ignore" }).status !== null;

describe.skipIf(seatbeltSkipsHere())(
  "seatbelt({ create: { unixSockets } }) (v1)",
  () => {
    let state = "";
    // Under /tmp, which the sandbox can't see, and short for macOS's 104 bytes.
    let sockets = "";
    const servers: Server[] = [];
    const originalState = process.env["XDG_STATE_HOME"];

    beforeEach(async () => {
      state = await realpath(await mkdtemp("/tmp/v1-sb-us-"));
      sockets = await mkdtemp("/tmp/v1-us-");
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
      process.env["XDG_STATE_HOME"] = originalState;
      await rm(state, { recursive: true, force: true });
      await rm(sockets, { recursive: true, force: true });
    });

    /** A listening socket at `name` in the test's socket folder: its path as given, under /tmp. */
    const socketNamed = async (name: string): Promise<string> => {
      const socketPath = path.join(sockets, name);
      servers.push(await listenAt(socketPath));
      return socketPath;
    };

    it("can't reach a host socket by default", async () => {
      const socket = await socketNamed("a.sock");
      await using sandbox = await createSandbox({ provider: seatbelt() });

      const code = await exitCodeOf(sandbox, connectCommand(socket));

      expect(code).toBe(3);
    });

    it("reaches a listed socket, by its exact path, and not its neighbour", async () => {
      const listed = await socketNamed("listed.sock");
      const neighbour = await socketNamed("neighbour.sock");
      await using sandbox = await createSandbox({
        provider: seatbelt({ create: { unixSockets: [listed] } }),
      });

      const codes = [
        await exitCodeOf(sandbox, connectCommand(listed)),
        await exitCodeOf(sandbox, connectCommand(neighbour)),
      ];

      expect(codes).toStrictEqual([0, 3]);
    });

    it("keeps unixSockets on reattach, which reads them back from the sandbox", async () => {
      const listed = await socketNamed("kept.sock");
      await using sandbox = await createSandbox({
        provider: seatbelt({ create: { unixSockets: [listed] } }),
      });
      const again = await reattachOrFail(sandbox.sandboxId);

      const code = await exitCodeOf(again, connectCommand(listed));

      expect(code).toBe(0);
    });

    it("keeps a container engine's socket denied, even when listed, but reaches one listed elsewhere in the home folder", async () => {
      const engineDir = path.join(homedir(), ".docker");
      await mkdir(engineDir, { recursive: true });
      const engine = path.join(engineDir, `v1-us-${String(process.pid)}.sock`);
      const other = path.join(homedir(), `.v1-us-${String(process.pid)}.sock`);
      servers.push(await listenAt(engine), await listenAt(other));
      try {
        await using sandbox = await createSandbox({
          provider: seatbelt({ create: { unixSockets: [engine, other] } }),
        });

        const codes = [
          await exitCodeOf(sandbox, connectCommand(engine)),
          await exitCodeOf(sandbox, connectCommand(other)),
        ];

        expect(codes).toStrictEqual([3, 0]);
      } finally {
        await rm(engine, { force: true });
        await rm(other, { force: true });
      }
    });

    it.skipIf(!HAS_SSH_AGENT)(
      "lets ssh-add talk to a listed ssh-agent, and only a listed one",
      async () => {
        const agentSocket = path.join(sockets, "ssh.sock");
        const stopAgent = startSshAgent(agentSocket);
        try {
          const sshAdd = async (unixSockets: readonly string[]) => {
            await using sandbox = await createSandbox({
              provider: seatbelt({ create: { unixSockets } }),
              env: { SSH_AUTH_SOCK: agentSocket },
            });
            return await exitCodeOf(sandbox, "ssh-add -l");
          };

          // 1: the agent answered, and holds no keys. 2: no agent reached.
          await expect(sshAdd([])).resolves.toBe(2);
          await expect(sshAdd([agentSocket])).resolves.toBe(1);
        } finally {
          stopAgent();
        }
      },
    );
  },
);
