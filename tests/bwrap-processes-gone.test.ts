import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// No process of a bwrap() sandbox may still be running once its exec has
// resolved or it has closed, whatever session it is in.

const BWRAP = NATIVE_PROVIDERS.find((p) => p.name === "bwrap()");
if (BWRAP === undefined) {
  throw new Error("NATIVE_PROVIDERS has no bwrap() entry");
}

describe.skipIf(skipsHere(BWRAP))("a process started under bwrap()", () => {
  let repo = "";

  beforeAll(() => {
    assertUsable(BWRAP);
  });

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-bwrap-gone-"));
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  const open = async () =>
    bwrap().create({
      worktreePath: repo,
      hostRepoPath: repo,
      mounts: [{ hostPath: repo, sandboxPath: repo }],
      env: {},
    });

  /** The host PID of the one process running `sleep <seconds>`, once it's there. */
  const hostPidOf = async (seconds: string): Promise<string> => {
    const { stdout } = spawnSync("pgrep", ["-fx", `sleep ${seconds}`], {
      encoding: "utf8",
    });
    const pid = stdout.trim();
    if (pid !== "") {
      return pid;
    }
    await sleep(5);
    return hostPidOf(seconds);
  };

  /** A sleep no other process runs. */
  const uniqueSleep = (n: number): string => `300.${process.pid}${n}`;

  // Timing varies, so it looks five times.
  it.each([1, 2, 3, 4, 5])(
    "has gone when its exec resolves, even in its own session (try %i)",
    async (n) => {
      const handle = await open();
      const seconds = uniqueSleep(n);
      try {
        const running = handle.exec(
          `setsid sleep ${seconds} >/dev/null 2>&1 </dev/null & while [ ! -f go ]; do sleep 0.01; done`,
        );
        const pid = await hostPidOf(seconds);
        writeFileSync(path.join(repo, "go"), "");
        await running;

        expect(existsSync(`/proc/${pid}`)).toBe(false);
      } finally {
        await handle.close();
      }
    },
  );

  it("has gone when close() resolves, with its exec still running", async () => {
    const handle = await open();
    const seconds = uniqueSleep(9);
    const running = handle
      .exec(
        `setsid sleep ${seconds} >/dev/null 2>&1 </dev/null & exec sleep 301`,
      )
      .catch(() => undefined);
    const pid = await hostPidOf(seconds);

    await handle.close();

    expect(existsSync(`/proc/${pid}`)).toBe(false);
    await running;
  });

  /** Many processes, so that the sandbox's processes take a while to go. */
  const crowd = `for i in $(seq 200); do setsid sleep 299 >/dev/null 2>&1 </dev/null & done`;

  it.each([1, 2, 3])(
    "has gone when close() resolves, just after its exec (try %i)",
    async (n) => {
      const handle = await open();
      const seconds = uniqueSleep(10 + n);
      writeFileSync(path.join(repo, "running"), "");
      const running = handle.exec(
        `${crowd}; setsid sleep ${seconds} >/dev/null 2>&1 </dev/null & while [ -f running ]; do sleep 0.001; done`,
      );
      const pid = await hostPidOf(seconds);
      rmSync(path.join(repo, "running"));
      await running;

      await handle.close();

      expect(existsSync(`/proc/${pid}`)).toBe(false);
    },
  );

  /** Node, in the repo so it can import the package, running `code` as a module. */
  const startHost = (code: string) =>
    spawn(process.execPath, ["--input-type=module", "-e", code], {
      cwd: process.cwd(),
      stdio: "ignore",
    });

  it.each([1, 2, 3])(
    "has gone when the host exits on SIGTERM just after an exec (try %i)",
    async (n) => {
      const seconds = uniqueSleep(20 + n);
      writeFileSync(path.join(repo, "running"), "");
      const host = startHost(`
        import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
        const repo = ${JSON.stringify(repo)};
        const handle = await bwrap().create({
          worktreePath: repo,
          hostRepoPath: repo,
          mounts: [{ hostPath: repo, sandboxPath: repo }],
          env: {},
        });
        await handle.exec("${crowd}; setsid sleep ${seconds} >/dev/null 2>&1 </dev/null & while [ -f running ]; do sleep 0.001; done");
        process.kill(process.pid, "SIGTERM");
      `);
      const exited = once(host, "exit");
      const pid = await hostPidOf(seconds);
      rmSync(path.join(repo, "running"));

      await exited;

      expect(existsSync(`/proc/${pid}`)).toBe(false);
    },
  );
});
