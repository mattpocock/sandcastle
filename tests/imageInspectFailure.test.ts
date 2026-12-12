import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SandboxProvider } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";

// Before it starts a container, docker() or podman() runs `<engine> image
// inspect`. Only an image the engine says it doesn't have is reported as not
// built; any other failure says what went wrong. No real engine runs here: a
// fake `docker`/`podman` on PATH replays what the real CLIs print (Docker
// 29.8.2, Podman 4.9.3, on Linux) and their exit codes. The fake is a POSIX
// shell script, so the tests that need one don't run on Windows.

const IMAGE = "sandcastle:app";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "e2e-image-inspect-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** Starts a sandbox from `provider`, then closes it. */
const startOn = async (provider: SandboxProvider): Promise<void> => {
  if (provider.tag !== "bind-mount") {
    throw new Error(`expected a bind-mount provider, got ${provider.tag}`);
  }
  const handle = await provider.create({
    worktreePath: dir,
    hostRepoPath: dir,
    mounts: [{ hostPath: dir, sandboxPath: "/home/agent/workspace" }],
    env: {},
  });
  await handle.close();
};

interface FakeFailure {
  /** What `<engine> image inspect` prints to stderr before it fails. */
  readonly stderr: string;
  readonly exitCode: number;
  /** Whether the engine answers: if not, every command fails like `image inspect`. */
  readonly reachable: boolean;
  /** What `podman machine list` prints: one running machine by default. */
  readonly machines?: string;
}

/** Puts a fake `engine` first on PATH whose `image inspect` fails. */
const fakeEngine = (
  engine: "docker" | "podman",
  { stderr, exitCode, reachable, machines = '[{"Running":true}]' }: FakeFailure,
): void => {
  writeFileSync(path.join(dir, "stderr"), `${stderr}\n`);
  writeFileSync(
    path.join(dir, engine),
    [
      "#!/bin/sh",
      `if [ "$1" = machine ]; then echo '${machines}'; exit 0; fi`,
      `if [ "$1" != image ] && ${String(reachable)}; then exit 0; fi`,
      `cat '${path.join(dir, "stderr")}' >&2`,
      `exit ${String(exitCode)}`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${dir}${path.delimiter}${process.env["PATH"] ?? ""}`);
};

const engines = {
  docker: {
    provider: docker,
    notBuilt: `Image '${IMAGE}' not found locally. Build it first with 'sandcastle docker build-image'.`,
    unreachable: "Can't reach the Docker engine",
    notInstalled: "Can't run 'docker': it isn't installed, or isn't on PATH.",
  },
  podman: {
    provider: podman,
    notBuilt: `Image '${IMAGE}' not found locally. Build it first with 'podman build -t ${IMAGE} .'`,
    unreachable: "Can't reach the Podman engine",
    notInstalled: "Can't run 'podman': it isn't installed, or isn't on PATH.",
  },
} as const;

describe.skipIf(process.platform === "win32")(
  "a failed image inspect, before the container starts",
  () => {
    it.each([
      {
        engine: "docker",
        from: "Docker",
        stderr: `Error response from daemon: No such image: ${IMAGE}`,
        exitCode: 1,
      },
      {
        engine: "docker",
        from: "Podman's docker command",
        stderr: `Error: ${IMAGE}: image not known`,
        exitCode: 125,
      },
      {
        engine: "podman",
        from: "Podman",
        stderr: `Error: ${IMAGE}: image not known`,
        exitCode: 125,
      },
      {
        engine: "podman",
        from: "a remote Podman",
        stderr: `Error: unable to inspect "${IMAGE}": failed to find image ${IMAGE}: ${IMAGE}: image not known`,
        exitCode: 125,
      },
    ] as const)(
      "$engine() says how to build an image missing from $from",
      async ({ engine, stderr, exitCode }) => {
        fakeEngine(engine, { stderr, exitCode, reachable: true });
        const { provider, notBuilt } = engines[engine];

        // An Error, not a string: the whole message has to match.
        await expect(startOn(provider({ imageName: IMAGE }))).rejects.toThrow(
          new Error(notBuilt),
        );
      },
    );

    it.each([
      {
        engine: "docker",
        host: "a TCP host",
        stderr:
          "Cannot connect to the Docker daemon at tcp://127.0.0.1:1. Is the docker daemon running?",
        exitCode: 1,
      },
      {
        engine: "docker",
        host: "a missing socket",
        stderr:
          "failed to connect to the docker API at unix:///tmp/none.sock; check if the path is correct and if the daemon is running: dial unix /tmp/none.sock: connect: no such file or directory",
        exitCode: 1,
      },
      {
        engine: "podman",
        host: "a TCP host",
        stderr:
          'Error: unable to connect to Podman socket: Get "http://d/v4.9.3/libpod/_ping": dial tcp 127.0.0.1:1: connect: connection refused: tcp://127.0.0.1:1',
        exitCode: 125,
      },
    ] as const)(
      "$engine() says the engine at $host is unreachable, with its stderr",
      async ({ engine, stderr, exitCode }) => {
        fakeEngine(engine, { stderr, exitCode, reachable: false });
        const { provider, unreachable } = engines[engine];

        const started = startOn(provider({ imageName: IMAGE }));

        await expect(started).rejects.toThrow(unreachable);
        await expect(started).rejects.toThrow(stderr);
      },
    );

    it.each([
      {
        engine: "docker",
        stderr: "Error response from daemon: invalid reference format",
        exitCode: 1,
      },
      {
        engine: "podman",
        stderr: "Error: invalid reference format",
        exitCode: 125,
      },
    ] as const)(
      "$engine() passes on any other failure's stderr",
      async ({ engine, stderr, exitCode }) => {
        fakeEngine(engine, { stderr, exitCode, reachable: true });

        await expect(
          startOn(engines[engine].provider({ imageName: IMAGE })),
        ).rejects.toThrow(
          `'${engine} image inspect ${IMAGE}' failed: ${stderr}`,
        );
      },
    );

    it("podman() says no Podman Machine is running, on macOS", async () => {
      fakeEngine("podman", {
        stderr: "",
        exitCode: 125,
        reachable: false,
        machines: "[]",
      });
      const { platform } = process;
      Object.defineProperty(process, "platform", { value: "darwin" });

      try {
        await expect(startOn(podman({ imageName: IMAGE }))).rejects.toThrow(
          "Podman Machine is not running. Run 'podman machine init && podman machine start' first.",
        );
      } finally {
        Object.defineProperty(process, "platform", { value: platform });
      }
    });
  },
);

// An empty PATH directory stands in for a host without the CLI, so this runs
// on every platform. On macOS and Windows, podman() runs `podman machine
// list` first, which fails the same way.
describe.each(["docker", "podman"] as const)(
  "%s() with no such CLI on PATH",
  (engine) => {
    it("says the CLI isn't installed", async () => {
      vi.stubEnv("PATH", dir);
      const { provider, notInstalled } = engines[engine];

      await expect(startOn(provider({ imageName: IMAGE }))).rejects.toThrow(
        notInstalled,
      );
    });
  },
);
