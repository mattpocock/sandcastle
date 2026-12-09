import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Sandbox, SandboxProvider } from "@ai-hero/sandcastle";
import { createSandbox } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import { describeExecAbort } from "./helpers/execAbortSpec.js";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// `createSandbox().exec()` with a `signal`, through the public API, on the
// providers that run on this host: no-sandbox everywhere, bwrap() on Linux
// and seatbelt() on macOS. docker() and podman() run the same cases in
// tests/local/helpers/containerProviderSpec.ts.

const isWindows = process.platform === "win32";

/** A fresh repo, and the sandboxes opened on it, closed after each test. */
const useRepo = (make: () => SandboxProvider) => {
  let repo = "";
  const sandboxes: Sandbox[] = [];

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-exec-abort-"));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(async () => {
    await Promise.all(sandboxes.splice(0).map(async (s) => s.close()));
    rmSync(repo, { recursive: true, force: true });
  });

  return async (): Promise<Sandbox> => {
    const sandbox = await createSandbox({
      branch: `abort-${String(sandboxes.length)}`,
      cwd: repo,
      sandbox: make(),
    });
    sandboxes.push(sandbox);
    return sandbox;
  };
};

describe.skipIf(isWindows)("exec signal: noSandbox()", () => {
  const open = useRepo(() => noSandbox());
  describeExecAbort(async () => {
    const sandbox = await open();
    return {
      exec: async (command, options) => sandbox.exec(command, options),
      hostDir: sandbox.worktreePath,
    };
  });
});

describe.skipIf(!isWindows)("exec signal: noSandbox() on Windows", () => {
  const open = useRepo(() => noSandbox());

  it("rejects with the reason of an already-aborted signal", async () => {
    const sandbox = await open();
    const reason = new Error("stopped before it started");

    await expect(
      sandbox.exec("node --version", { signal: AbortSignal.abort(reason) }),
    ).rejects.toBe(reason);
  });

  it("kills a running command on abort and rejects with the reason", async () => {
    const sandbox = await open();
    const controller = new AbortController();
    const reason = new Error("stopped by the user");
    const started = Date.now();

    const running = sandbox.exec(
      `node -e "console.log('started'); setTimeout(() => {}, 30000)"`,
      {
        signal: controller.signal,
        onLine: (line) => {
          if (line.trim() === "started") {
            controller.abort(reason);
          }
        },
      },
    );

    await expect(running).rejects.toBe(reason);
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 30_000);
});

describe.each(NATIVE_PROVIDERS)("exec signal: $name", (provider) => {
  describe.skipIf(skipsHere(provider))("on this host", () => {
    beforeAll(() => {
      assertUsable(provider);
    });
    const open = useRepo(provider.make);
    describeExecAbort(async () => {
      const sandbox = await open();
      return {
        exec: async (command, options) => sandbox.exec(command, options),
        hostDir: sandbox.worktreePath,
      };
    });
  });
});
