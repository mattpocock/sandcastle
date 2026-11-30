import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import {
  access,
  appendFile,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { seatbelt } from "@ai-hero/sandcastle/v1/sandboxes/seatbelt";
import { seatbeltSkipsHere } from "./helpers/localAgents.js";

// v1's seatbelt({ create: { fsevents } }). On macOS, fs.watch on a dir
// (recursive or not) uses FSEvents, a Mach service. By default the profile
// denies it, so such a watcher fails at once and FSEvents tells the sandbox
// nothing about a dir it can't read; `fsevents: true` allows it, so watching
// a folder works. The option check runs on every OS; the rest on the real
// `sandbox-exec`, macOS only (the macOS CI job runs it). The macOS live
// check (seatbelt-fsevents) compares each mode with the host.

/**
 * Run as `node watch.mjs <mode> <target> <ready>`: watches `target`, writes
 * `ready` once watching, and after a few seconds prints one line,
 * `RESULT {"events", "error"}`, with each event's file name.
 */
const WATCHER = String.raw`import { watch, writeFileSync } from "node:fs";
const [mode, target, ready] = process.argv.slice(2);
const seen = { events: [], error: null };
let watcher;
try {
  watcher = watch(target, { recursive: mode === "recursive" }, (_, name) => {
    seen.events.push(String(name));
  });
  watcher.on("error", (e) => { seen.error = String(e); });
} catch (e) {
  seen.error = String(e);
}
await new Promise((r) => setTimeout(r, 1000));
writeFileSync(ready, "ready\n");
await new Promise((r) => setTimeout(r, 3000));
watcher?.close();
console.log("RESULT " + JSON.stringify(seen));
`;

interface Seen {
  readonly events: readonly string[];
  readonly error: string | null;
}

const parse = (out: string): Seen => {
  const line = out
    .split("\n")
    .find((l) => l.startsWith("RESULT "))
    ?.slice("RESULT ".length);
  const value: unknown = line === undefined ? undefined : JSON.parse(line);
  if (
    typeof value !== "object" ||
    value === null ||
    !("events" in value) ||
    !Array.isArray(value.events)
  ) {
    return { events: [], error: `no result: ${out}` };
  }
  const error = "error" in value ? value.error : null;
  return {
    events: value.events.map(String),
    error: error === null ? null : JSON.stringify(error),
  };
};

const exists = async (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false,
  );

/** Once `ready` exists, appends to `file` from the host. */
const changeWhenReady = async (
  ready: string,
  file: string,
  triesLeft = 100,
): Promise<void> => {
  if (await exists(ready)) {
    await appendFile(file, "changed\n");
    return;
  }
  if (triesLeft > 0) {
    await sleep(100);
    await changeWhenReady(ready, file, triesLeft - 1);
  }
};

const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

/** The message seatbelt() throws at construction, or "" if it doesn't throw. */
const constructionError = (fsevents: unknown): string => {
  try {
    // @ts-expect-error a non-boolean, as from untyped JS
    seatbelt({ create: { fsevents } });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

describe("seatbelt({ create: { fsevents } }) (v1)", () => {
  it.each([["yes"], [1], [null]])("rejects %j, on every OS", (fsevents) => {
    expect(constructionError(fsevents)).toMatch(
      /^seatbelt\(\): create\.fsevents must be a boolean/u,
    );
  });
});

describe.skipIf(seatbeltSkipsHere())(
  "fs.watch under v1's seatbelt(), on the real sandbox-exec",
  () => {
    let state = "";
    let secret = "";
    const originalState = process.env["XDG_STATE_HOME"];

    beforeEach(async () => {
      // Under /tmp, so the keeper's socket path fits macOS's 104-byte limit.
      state = await realpath(await mkdtemp("/tmp/v1-sb-fsevents-"));
      process.env["XDG_STATE_HOME"] = state;
      secret = realpathSync(
        mkdtempSync(path.join(tmpdir(), "v1-seatbelt-secret-")),
      );
    });

    afterEach(async () => {
      process.env["XDG_STATE_HOME"] = originalState;
      await rm(state, { recursive: true, force: true });
      rmSync(secret, { recursive: true, force: true });
    });

    /** Watches `target` from the sandbox in `mode` while the host changes `file`. */
    const watchInSandbox = async (watch: {
      readonly fsevents: boolean;
      readonly mode: "dir" | "recursive";
      readonly target: (workspace: string) => string;
      readonly file: (workspace: string) => string;
    }): Promise<Seen> => {
      await using sandbox = await createSandbox({
        provider: seatbelt({ create: { fsevents: watch.fsevents } }),
      });
      const workspace = sandbox.workingDirectory;
      const watched = path.join(workspace, "watched");
      mkdirSync(watched);
      await writeFile(path.join(watched, "watched.txt"), "start\n");
      const script = path.join(workspace, "watch.mjs");
      await writeFile(script, WATCHER);
      const ready = path.join(workspace, "ready");
      const args = [script, watch.mode, watch.target(workspace), ready];
      const [result] = await Promise.all([
        sandbox.exec({
          command: `node ${args.map((a) => quote(a)).join(" ")} 2>&1`,
          allowFailure: true,
        }),
        changeWhenReady(ready, watch.file(workspace)),
      ]);
      return parse(result.stdout);
    };

    const watchedFile = (workspace: string): string =>
      path.join(workspace, "watched", "watched.txt");
    const watchedDir = (workspace: string): string =>
      path.join(workspace, "watched");

    it.each(["dir", "recursive"] as const)(
      "with create.fsevents: true, sees a change made from outside, watching a workspace dir in %s mode",
      async (mode) => {
        const seen = await watchInSandbox({
          fsevents: true,
          mode,
          target: watchedDir,
          file: watchedFile,
        });

        expect(seen.error).toBeNull();
        expect(seen.events).toContain("watched.txt");
      },
      60_000,
    );

    it.each(["dir", "recursive"] as const)(
      "by default, can't watch a workspace dir in %s mode",
      async (mode) => {
        const seen = await watchInSandbox({
          fsevents: false,
          mode,
          target: watchedDir,
          file: watchedFile,
        });

        expect(seen.events).toStrictEqual([]);
        expect(seen.error).toMatch(/EMFILE/u);
      },
      60_000,
    );

    it.each(["dir", "recursive"] as const)(
      "by default, sees nothing in a dir it can't read, watching it in %s mode",
      async (mode) => {
        const file = path.join(secret, "secret.txt");
        await writeFile(file, "start\n");

        const seen = await watchInSandbox({
          fsevents: false,
          mode,
          target: () => secret,
          file: () => file,
        });

        expect(seen.events).toStrictEqual([]);
        expect(seen.error).toMatch(/EPERM|ENOENT|EMFILE/u);
      },
      60_000,
    );

    it("by default, sees no path in a dir it can't read, watching / recursively", async () => {
      const file = path.join(secret, "secret.txt");
      await writeFile(file, "start\n");

      const seen = await watchInSandbox({
        fsevents: false,
        mode: "recursive",
        target: () => "/",
        file: () => file,
      });

      expect(seen.events).toStrictEqual([]);
      expect(seen.error).toMatch(/EMFILE/u);
    }, 60_000);
  },
);
