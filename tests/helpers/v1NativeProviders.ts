import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { vi } from "vitest";
import { createSandbox, reattachSandbox } from "@ai-hero/sandcastle/v1";
import { bwrap } from "@ai-hero/sandcastle/v1/sandboxes/bwrap";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
import { bwrapSkipsHere, seatbeltSkipsHere } from "./localAgents.js";
import { eventually, someProcessMentions } from "./localHost.js";

// The v1 local providers (bwrap(), seatbelt()) as the containment suites
// run them: each skipped where its own suite skips (off its OS, or where its
// tool is missing outside CI; with `CI` set a missing tool fails instead),
// and each test given its own XDG_STATE_HOME, so the sandboxes' folders and
// keepers are its own.

export const V1_NATIVE_PROVIDERS = [
  {
    name: "bwrap()",
    kind: "bwrap",
    skips: bwrapSkipsHere,
    open: async (env?: Readonly<Record<string, string>>) =>
      createSandbox({
        provider: bwrap(),
        ...(env === undefined ? {} : { env }),
      }),
    reattach: async (sandboxId: string) =>
      reattachSandbox({ provider: bwrap(), sandboxId }),
    // Under the test file's own TMPDIR, which processGuard watches.
    makeState: async () => mkdtemp(path.join(tmpdir(), "v1-nc-")),
  },
  {
    name: "seatbelt()",
    kind: "seatbelt",
    skips: seatbeltSkipsHere,
    open: async (env?: Readonly<Record<string, string>>) =>
      createSandbox({
        provider: seatbelt(),
        ...(env === undefined ? {} : { env }),
      }),
    reattach: async (sandboxId: string) =>
      reattachSandbox({ provider: seatbelt(), sandboxId }),
    // Short, for macOS's 104-byte socket paths (see tests/v1-seatbelt.test.ts).
    makeState: async () => realpath(await mkdtemp("/tmp/v1-nc-")),
  },
] as const;

export type V1NativeProvider = (typeof V1_NATIVE_PROVIDERS)[number];

/** Points XDG_STATE_HOME at a new folder for one test (`vi.unstubAllEnvs()` undoes it); returns it. */
export const useNewState = async (
  provider: V1NativeProvider,
): Promise<string> => {
  const state = await provider.makeState();
  vi.stubEnv("XDG_STATE_HOME", state);
  return state;
};

/**
 * Closes, through its keeper, every sandbox still in `state`, waits for
 * every process naming `state` to go, then deletes it.
 */
export const closeEverySandboxIn = async (
  provider: V1NativeProvider,
  state: string,
): Promise<void> => {
  const ids = await readdir(path.join(state, "sandcastle", "sandboxes")).catch(
    (): string[] => [],
  );
  await Promise.all(
    ids.map(async (sandboxId) =>
      provider.reattach(sandboxId).then(
        async (handle) => handle?.close(),
        () => undefined,
      ),
    ),
  );
  await eventually(async () => {
    const running = await someProcessMentions(state);
    return !running;
  }, 10_000);
  // Node's rm can't delete a tree deeper than PATH_MAX.
  spawnSync("rm", ["-rf", state]);
};
