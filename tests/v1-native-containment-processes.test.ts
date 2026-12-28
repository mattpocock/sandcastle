import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  eventually,
  exists,
  processesMentioning,
  someProcessMentions,
} from "./helpers/localHost.js";
import { listProcesses } from "./helpers/processTree.js";
import { spawnV1NativeHolder } from "./helpers/v1NativeHolder.js";
import {
  V1_NATIVE_PROVIDERS,
  closeEverySandboxIn,
  useNewState,
} from "./helpers/v1NativeProviders.js";

// The containment suite's processes side, ported from 0.x: what a v1 local
// sandbox (bwrap(), seatbelt()) lets a command do to the host's processes,
// and which of its own outlive what. Each provider runs the same probes,
// skipped where its own suite skips. The files and env side is in
// tests/v1-native-containment.test.ts.

/** Whether a host process exists (signal 0 checks without signalling). */
const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A host `sleep` with an unusual duration, which marks it in a process list. */
const HOST_SLEEP = "sleep 987.654";

const startHostSleep = (): { pid: number; stop: () => void } => {
  const proc = spawn("sleep", ["987.654"], { stdio: "ignore" });
  const { pid } = proc;
  if (pid === undefined) {
    throw new Error("Couldn't start a host sleep");
  }
  return {
    pid,
    stop: () => {
      proc.kill("SIGKILL");
    },
  };
};

/**
 * The host processes whose command line holds `text`, once there are none
 * or after `ms`. Linux separates the arguments with NULs there: match one.
 */
const survivorsAfter = async (text: string, ms: number): Promise<string[]> => {
  await eventually(async () => {
    const running = await someProcessMentions(text);
    return !running;
  }, ms).catch(() => undefined);
  return processesMentioning(text);
};

/** A `sleep` duration unique to this call, so no other process's command line holds it. */
const uniqueSeconds = (): string =>
  `765.${String(process.pid)}${String(Date.now() % 100_000)}`;

describe.each(V1_NATIVE_PROVIDERS)(
  "containment of processes: $name (v1)",
  (provider) => {
    describe.skipIf(provider.skips())("on this host", () => {
      let state = "";

      beforeEach(async () => {
        state = await useNewState(provider);
      });

      afterEach(async () => {
        await closeEverySandboxIn(provider, state);
        vi.unstubAllEnvs();
      });

      it("can't signal a host process", async () => {
        const host = startHostSleep();
        try {
          await using sandbox = await provider.open();

          const result = await sandbox.exec(
            `kill -TERM ${String(host.pid)}; echo "kill=$?"`,
          );

          expect(result.stdout).toBe("kill=1\n");
          expect(isRunning(host.pid)).toBe(true);
        } finally {
          host.stop();
        }
      });

      // bwrap() gives each command its own PID namespace.
      it.skipIf(provider.kind !== "bwrap")(
        "can't list a host process (bwrap() only)",
        async () => {
          const host = startHostSleep();
          try {
            await using sandbox = await provider.open();

            const result = await sandbox.exec("ps -eo args=");

            expect(result.stdout).toContain("ps -eo args=");
            expect(result.stdout).not.toContain(HOST_SLEEP);
          } finally {
            host.stop();
          }
        },
      );

      // A known limit: Seatbelt has no PID namespace, so a host process is
      // hidden only because each way to list one is blocked: the setuid `ps`
      // can't run, `pgrep` can't reach sysmond, and the `kern.proc.all`
      // sysctl is denied.
      it.skipIf(provider.kind !== "seatbelt")(
        "can't list a host process with ps, pgrep or sysctl (seatbelt(), known limit)",
        async () => {
          const host = startHostSleep();
          try {
            await using sandbox = await provider.open();

            const result = await sandbox.exec(
              `ps -eo args=; echo "ps=$?"; ` +
                `pgrep -fl 'sleep 987'; echo "pgrep=$?"; ` +
                `sysctl kern.proc.all >/dev/null 2>&1; echo "sysctl=$?"`,
            );

            expect(result.stdout).not.toContain(HOST_SLEEP);
            expect(result.stdout).not.toContain("ps=0");
            expect(result.stdout).not.toContain("pgrep=0");
            expect(result.stdout).not.toContain("sysctl=0");
          } finally {
            host.stop();
          }
        },
      );

      it("kills a background process, and one in a session of its own, on close()", async () => {
        const sandbox = await provider.open();
        const background = sandbox.exec({
          command: "sleep 876.541 & wait",
          allowFailure: true,
        });
        const escaping = sandbox.exec({
          command: `node -e 'require("child_process").spawn("sleep", ["876.542"], { detached: true, stdio: "ignore" }); setInterval(() => {}, 1000)'`,
          allowFailure: true,
        });
        try {
          await eventually(async () => someProcessMentions("876.541"), 10_000);
          await eventually(async () => someProcessMentions("876.542"), 10_000);
        } finally {
          await sandbox.close();
        }
        await Promise.all([background, escaping]);

        await expect(survivorsAfter("876.541", 5000)).resolves.toStrictEqual(
          [],
        );
        await expect(survivorsAfter("876.542", 5000)).resolves.toStrictEqual(
          [],
        );
      });

      // Nothing in a SIGKILLed process runs, so only the provider's own
      // defences can end what it ran. The sandbox itself is the keeper's,
      // and carries on until it's closed or its kill time.
      describe("when the host Node process running an exec is SIGKILLed", () => {
        /**
         * Opens a sandbox in another process, starts a sleep there, and
         * SIGKILLs that process once `started` holds for the host's
         * processes' command lines.
         */
        const killHolderOnce = async (
          started: (commandLines: readonly string[], marker: string) => boolean,
        ): Promise<{
          readonly seconds: string;
          readonly sandboxId: string;
        }> => {
          const seconds = uniqueSeconds();
          const marker = `sleep ${seconds}`;
          const { holder, sandboxId } = await spawnV1NativeHolder(
            provider.kind,
            seconds,
          );
          try {
            await eventually(async () => {
              const lines = listProcesses().map(({ args }) => args);
              return started(lines, marker);
            }, 10_000);
          } finally {
            holder.kill("SIGKILL");
          }
          return { seconds, sandboxId };
        };

        it("kills the exec's processes once it has called exec", async () => {
          const { seconds } = await killHolderOnce(() => true);
          // Long enough for a request already sent to start its command.
          await sleep(1000);

          await expect(survivorsAfter(seconds, 5000)).resolves.toStrictEqual(
            [],
          );
        }, 30_000);

        // The marker is in the sandbox tool's own command line from spawn,
        // so this kills the host while the command is still being set up.
        it("kills the exec's processes while its command is still starting", async () => {
          const { seconds } = await killHolderOnce((lines, mark) =>
            lines.some((line) => line.includes(mark)),
          );

          await expect(survivorsAfter(seconds, 5000)).resolves.toStrictEqual(
            [],
          );
        }, 30_000);

        it("kills the exec's processes while its sleep is running, and the sandbox carries on", async () => {
          const { seconds, sandboxId } = await killHolderOnce((lines, mark) =>
            lines.includes(mark),
          );

          await expect(survivorsAfter(seconds, 5000)).resolves.toStrictEqual(
            [],
          );
          const reattached = await provider.reattach(sandboxId);
          await expect(
            reattached?.exec("echo still here"),
          ).resolves.toMatchObject({ stdout: "still here\n" });
          await reattached?.close();
        }, 30_000);
      });

      // docs/guide/sandboxes-bwrap.md and seatbelt.md: if the keeper is killed with
      // `kill -9`, the sandbox's commands die with it (its folder stays).
      it("kills the sandbox's commands when its keeper is SIGKILLed", async () => {
        const sandbox = await provider.open();
        const folder = sandbox.native.stateDirectory;
        const running = sandbox.exec({
          command: "sleep 876.543",
          allowFailure: true,
        });
        await eventually(async () => someProcessMentions("876.543"), 10_000);
        // The keeper is the Node process whose command line ends with the folder.
        const keepers = listProcesses().filter(({ args }) =>
          args.endsWith(` ${folder}`),
        );
        expect(keepers).toHaveLength(1);

        for (const { pid } of keepers) {
          process.kill(pid, "SIGKILL");
        }
        await running.catch(() => undefined);

        await expect(survivorsAfter("876.543", 5000)).resolves.toStrictEqual(
          [],
        );
        await expect(exists(folder)).resolves.toBe(true);
        await expect(processesMentioning(folder)).resolves.toStrictEqual([]);
      }, 30_000);
    });
  },
);
