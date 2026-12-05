import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const TSX_LOADER = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const TESTS_TSCONFIG = path.join(import.meta.dirname, "tsconfig.json");

const HOLDER_SCRIPT = [
  'import { podman } from "@ai-hero/sandcastle/sandboxes/podman";',
  'const dir = process.env["SANDCASTLE_HOLD_DIR"] ?? "";',
  "const provider = podman();",
  'if (provider.tag !== "bind-mount") throw new Error("expected bind-mount");',
  "const handle = await provider.create({",
  "  worktreePath: dir,",
  "  hostRepoPath: dir,",
  '  mounts: [{ hostPath: dir, sandboxPath: "/home/agent/workspace" }],',
  "  env: {},",
  "});",
  String.raw`process.stdout.write("ready " + (handle.sandboxId ?? "") + "\n");`,
  "setInterval(() => undefined, 60_000);",
].join("\n");

interface FakePodmanWorld {
  readonly repo: string;
  readonly binDir: string;
  readonly stateDir: string;
  readonly runningMarker: string;
  readonly rmLog: string;
  readonly cleanup: () => void;
}

const createFakePodmanWorld = (): FakePodmanWorld => {
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-podman-sd-")));
  const binDir = mkdtempSync(path.join(tmpdir(), "e2e-podman-bin-"));
  const stateDir = mkdtempSync(path.join(tmpdir(), "e2e-podman-state-"));
  const runningMarker = path.join(stateDir, "running");
  const rmLog = path.join(stateDir, "rm-calls.log");

  const rmNodeScript = [
    'const fs = require("node:fs");',
    "const [marker, delayText] = process.argv.slice(1);",
    "const delayMs = Number(delayText);",
    "if (delayMs <= 0) { fs.rmSync(marker, { force: true }); }",
    "else { setTimeout(() => { fs.rmSync(marker, { force: true }); }, delayMs); }",
  ].join(" ");

  writeFileSync(
    path.join(binDir, "podman"),
    [
      "#!/bin/sh",
      'if [ "$1" = machine ]; then echo \'[{"Running":true}]\'; exit 0; fi',
      `if [ "$1" = run ]; then printf '%s\\n' "$*" > '${runningMarker}'; exit 0; fi`,
      'if [ "$1" = rm ]; then',
      `  printf '%s\\n' "$*" >> '${rmLog}'`,
      `  exec '${process.execPath}' -e '${rmNodeScript}' '${runningMarker}' "$FAKE_PODMAN_RM_DELAY_MS"`,
      "fi",
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  return {
    repo,
    binDir,
    stateDir,
    runningMarker,
    rmLog,
    cleanup: () => {
      rmSync(repo, { recursive: true, force: true });
      rmSync(binDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    },
  };
};

const spawnPodmanHolder = async (
  world: FakePodmanWorld,
  rmDelayMs: number,
): Promise<ChildProcess> => {
  const holder = spawn(
    process.execPath,
    ["--import", TSX_LOADER, "-e", HOLDER_SCRIPT],
    {
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: TESTS_TSCONFIG,
        SANDCASTLE_HOLD_DIR: world.repo,
        FAKE_PODMAN_RM_DELAY_MS: String(rmDelayMs),
        PATH: `${world.binDir}${path.delimiter}${process.env["PATH"] ?? ""}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  holder.stdout.setEncoding("utf8");
  holder.stderr.setEncoding("utf8");
  holder.stderr.on("data", (chunk: string) => {
    output += chunk;
  });
  const exited = once(holder, "exit").then(() => {
    throw new Error(`The podman holder exited early:\n${output}`);
  });
  const ready = (async (): Promise<void> => {
    for await (const chunk of holder.stdout) {
      output += String(chunk);
      if (output.includes("ready sandcastle-")) {
        return;
      }
    }
  })();
  await Promise.race([ready, exited]);
  return holder;
};

const waitForGone = async (file: string, timeoutMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const poll = (): void => {
      if (!existsSync(file)) {
        resolve(true);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      setTimeout(poll, 100);
    };
    poll();
  });

describe.skipIf(process.platform === "win32")(
  "podman() shutdown cleanup",
  () => {
    const cleanups: (() => void)[] = [];

    afterEach(() => {
      while (cleanups.length > 0) {
        cleanups.pop()?.();
      }
    });

    it("removes the container synchronously on SIGINT when rm finishes promptly", async () => {
      const world = createFakePodmanWorld();
      cleanups.push(world.cleanup);
      const holder = await spawnPodmanHolder(world, 0);
      expect(existsSync(world.runningMarker)).toBe(true);

      const exited = once(holder, "exit");
      holder.kill("SIGINT");
      await exited;

      expect(existsSync(world.runningMarker)).toBe(false);
      const calls = readFileSync(world.rmLog, "utf8").trim().split("\n");
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatch(/^rm -f --time 0 sandcastle-/u);
    }, 15_000);

    it("removes the container via detached fallback on SIGINT when rm exceeds the 5 s sync timeout", async () => {
      const world = createFakePodmanWorld();
      cleanups.push(world.cleanup);
      const holder = await spawnPodmanHolder(world, 6000);
      expect(existsSync(world.runningMarker)).toBe(true);

      const sigintAt = Date.now();
      const exited = once(holder, "exit");
      holder.kill("SIGINT");
      await exited;
      const exitElapsedMs = Date.now() - sigintAt;

      // Host process still exits near the 5 s sync cap without hanging for the slow removal.
      expect(exitElapsedMs).toBeLessThan(8000);
      // Wait for the detached fallback `podman rm` to outlive the host process and finish.
      await expect(waitForGone(world.runningMarker, 12_000)).resolves.toBe(
        true,
      );
      const calls = readFileSync(world.rmLog, "utf8").trim().split("\n");
      expect(calls).toHaveLength(2);
      expect(calls[1]).toMatch(/^rm -f --time 0 sandcastle-/u);
    }, 45_000);
  },
);
