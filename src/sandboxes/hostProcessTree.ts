/**
 * @internal Killing everything a host command started, for `noSandbox()`'s
 * cancellable `exec`.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { treeKiller } from "../hostShell.js";
import { registerShutdown } from "../v1/util/shutdownRegistry.js";

/** Ends a Windows process and every process it started, with `taskkill /T`. */
const killWindowsTree = async (pid: number | undefined): Promise<void> => {
  if (pid === undefined) {
    return;
  }
  const taskkill = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
    stdio: "ignore",
  });
  await once(taskkill, "close").catch(() => undefined);
};

/**
 * How to kill a spawned command's whole tree until it settles. On POSIX the
 * command must lead its own process group (`detached: true`), and while it
 * runs a shutdown teardown kills the group too, because a detached group no
 * longer gets the terminal's Ctrl-C. On Windows, `taskkill /T` ends the tree.
 */
export const watchProcessTree = (
  proc: ChildProcess,
): { readonly kill: () => Promise<void>; readonly settled: () => void } => {
  if (process.platform === "win32") {
    return {
      kill: async () => killWindowsTree(proc.pid),
      settled: () => undefined,
    };
  }
  const tree = treeKiller(proc, true);
  const unregisterShutdown = registerShutdown(tree.kill);
  return {
    kill: async () => {
      tree.kill();
    },
    settled: () => {
      tree.markExited();
      unregisterShutdown();
    },
  };
};
