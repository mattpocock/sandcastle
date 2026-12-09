import { existsSync, statSync } from "node:fs";
import { getEventListeners } from "node:events";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test } from "vitest";
import type { ExecResult } from "@ai-hero/sandcastle";

/** A sandbox to cancel commands in: its `exec`, and the host folder its commands start in. */
export interface AbortTarget {
  readonly exec: (
    command: string,
    options?: {
      readonly onLine?: (line: string) => void;
      readonly signal?: AbortSignal;
    },
  ) => Promise<ExecResult>;
  /** The host path of the folder an exec runs in by default. */
  readonly hostDir: string;
}

/** An `onLine` that aborts `controller` with `reason` when `marker` arrives. */
export const abortOn =
  (marker: string, controller: AbortController, reason: unknown) =>
  (line: string): void => {
    if (line.trim() === marker) {
      controller.abort(reason);
    }
  };

/** The size of a host file, 0 while it doesn't exist. */
const sizeOf = (file: string): number =>
  existsSync(file) ? statSync(file).size : 0;

/**
 * A command that starts a background child appending to `grow.txt` every
 * 50 ms for 20 s, prints `started`, and waits for the child.
 */
const GROWING = `(i=0; while [ $i -lt 400 ]; do echo x >> grow.txt; sleep 0.05; i=$((i + 1)); done) & echo started; wait`;

/**
 * The behaviour every provider that supports `exec`'s `signal` shares: a
 * pre-aborted signal starts nothing, an abort kills the command's whole
 * process tree and rejects with the signal's reason, and an abort after the
 * exec settles does nothing.
 */
export const describeExecAbort = (
  open: () => Promise<AbortTarget>,
  timeoutMs = 30_000,
): void => {
  test(
    "rejects with the reason of an already-aborted signal and starts nothing",
    async () => {
      const target = await open();
      const reason = new Error("stopped before it started");

      await expect(
        target.exec("echo ran > ran.txt", {
          signal: AbortSignal.abort(reason),
        }),
      ).rejects.toBe(reason);

      await sleep(500);
      expect(existsSync(path.join(target.hostDir, "ran.txt"))).toBe(false);
    },
    timeoutMs,
  );

  test(
    "kills a background child of the command on abort, then rejects with the reason",
    async () => {
      const target = await open();
      const controller = new AbortController();
      const reason = new Error("stopped by the user");
      const grow = path.join(target.hostDir, "grow.txt");

      const running = target.exec(GROWING, {
        signal: controller.signal,
        onLine: abortOn("started", controller, reason),
      });

      await expect(running).rejects.toBe(reason);
      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      const sizeAtAbort = sizeOf(grow);
      await sleep(600);
      expect(sizeOf(grow)).toBe(sizeAtAbort);
    },
    timeoutMs,
  );

  test(
    "ignores an abort once the command has settled, and leaves no listener",
    async () => {
      const target = await open();
      const controller = new AbortController();

      const result = await target.exec("echo done", {
        signal: controller.signal,
      });

      expect(result).toMatchObject({ exitCode: 0, stdout: "done\n" });
      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      controller.abort(new Error("too late"));
      await sleep(100);
    },
    timeoutMs,
  );
};
