import type * as FsPromises from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// A process's PID can be given to a new process once it has gone. bwrap()
// signals the sandbox's processes by PID, so it must never signal one that
// started after its own: here every later look at a process's state says it
// started at another time, as a new process given the same PID would.

const looked = vi.hoisted(() => new Set<string>());

/** `stat`, a `/proc/<pid>/stat` line, with a later start time (field 22). */
const startedLater = (stat: string): string => {
  const end = stat.lastIndexOf(")") + 2;
  const fields = stat.slice(end).split(" ");
  fields[19] = `${Number(fields[19]) + 1000}`;
  return `${stat.slice(0, end)}${fields.join(" ")}`;
};

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof FsPromises>();
  return {
    ...fs,
    readFile: async (
      file: Parameters<typeof fs.readFile>[0],
      options?: Parameters<typeof fs.readFile>[1],
    ) => {
      const content = await fs.readFile(file, options);
      if (
        typeof file !== "string" ||
        typeof content !== "string" ||
        !/^\/proc\/\d+\/stat$/u.test(file)
      ) {
        return content;
      }
      if (!looked.has(file)) {
        looked.add(file);
        return content;
      }
      return startedLater(content);
    },
  };
});

const BWRAP = NATIVE_PROVIDERS.find((p) => p.name === "bwrap()");
if (BWRAP === undefined) {
  throw new Error("NATIVE_PROVIDERS has no bwrap() entry");
}

describe.skipIf(skipsHere(BWRAP))("bwrap() and reused PIDs", () => {
  let repo = "";

  beforeAll(() => {
    assertUsable(BWRAP);
  });

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-bwrap-pid-"));
    looked.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(repo, { recursive: true, force: true });
  });

  it("never signals a PID its sandbox no longer holds", async () => {
    const kill = vi.spyOn(process, "kill");
    const handle = await bwrap().create({
      worktreePath: repo,
      hostRepoPath: repo,
      mounts: [{ hostPath: repo, sandboxPath: repo }],
      env: {},
    });
    // The sandbox close() spares ends by itself, as one whose PID was
    // reused would have.
    const running = handle.exec("sleep 1; kill -9 -1").catch(() => undefined);

    await handle.close();
    await running;

    expect(kill).not.toHaveBeenCalledWith(expect.any(Number), "SIGKILL");
  }, 20_000);
});
