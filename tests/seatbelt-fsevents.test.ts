import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// seatbelt({ fsevents }). On macOS, fs.watch on a dir (recursive or not)
// uses FSEvents, a Mach service. By default the profile denies it, so such a
// watcher fails at once and FSEvents tells the sandbox nothing about a dir
// it can't read; `fsevents: true` allows it, so watching a folder works. The
// option check runs on every OS; the rest on the real Seatbelt, macOS only
// (the macOS CI job runs it). The macOS live check (seatbelt-fsevents)
// compares each mode with the host.

const SEATBELT = NATIVE_PROVIDERS.find((p) => p.name === "seatbelt()");
if (SEATBELT === undefined) {
  throw new Error("NATIVE_PROVIDERS has no seatbelt() entry");
}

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

/** Once `ready` exists, appends to `file` from the host. */
const changeWhenReady = async (
  ready: string,
  file: string,
  triesLeft = 100,
): Promise<void> => {
  if (existsSync(ready)) {
    appendFileSync(file, "changed\n");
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
    seatbelt({ fsevents });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

describe("seatbelt({ fsevents })", () => {
  it.each([["yes"], [1], [null]])("rejects %j, on every OS", (fsevents) => {
    expect(constructionError(fsevents)).toMatch(
      /^seatbelt\(\): fsevents must be a boolean/u,
    );
  });
});

describe.skipIf(skipsHere(SEATBELT))(
  "fs.watch under seatbelt(), on the real Seatbelt",
  () => {
    let repo = "";
    let secret = "";

    beforeEach(() => {
      assertUsable(SEATBELT);
      repo = mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-fsevents-"));
      secret = realpathSync(
        mkdtempSync(path.join(tmpdir(), "e2e-seatbelt-secret-")),
      );
      const git = (...args: string[]): void => {
        execFileSync("git", args, { cwd: repo, stdio: "ignore" });
      };
      git("init", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# repo\n");
      writeFileSync(path.join(repo, ".gitignore"), "watched/\n");
      git("add", ".");
      git("commit", "-m", "init");
    });

    afterEach(() => {
      rmSync(repo, { recursive: true, force: true });
      rmSync(secret, { recursive: true, force: true });
    });

    /** Watches `target` from the sandbox in `mode` while the host changes `file`. */
    const watchInSandbox = async (watch: {
      readonly fsevents: boolean;
      readonly mode: "dir" | "recursive";
      readonly target: (worktree: string) => string;
      readonly file: (worktree: string) => string;
    }): Promise<Seen> => {
      await using sandbox = await createSandbox({
        branch: "work",
        sandbox: seatbelt({ fsevents: watch.fsevents }),
        cwd: repo,
      });
      const worktree = sandbox.worktreePath;
      const watched = path.join(worktree, "watched");
      mkdirSync(watched);
      writeFileSync(path.join(watched, "watched.txt"), "start\n");
      const script = path.join(watched, "watch.mjs");
      writeFileSync(script, WATCHER);
      const ready = path.join(watched, "ready");
      const args = [script, watch.mode, watch.target(worktree), ready];
      const [result] = await Promise.all([
        sandbox.exec(`node ${args.map((a) => quote(a)).join(" ")} 2>&1`),
        changeWhenReady(ready, watch.file(worktree)),
      ]);
      return parse(result.stdout);
    };

    const inWorktree = (worktree: string): string =>
      path.join(worktree, "watched", "watched.txt");
    const worktreeDir = (worktree: string): string =>
      path.dirname(inWorktree(worktree));

    it.each(["dir", "recursive"] as const)(
      "with fsevents: true, sees a change made from outside, watching a worktree dir in %s mode",
      async (mode) => {
        const seen = await watchInSandbox({
          fsevents: true,
          mode,
          target: worktreeDir,
          file: inWorktree,
        });

        expect(seen.error).toBeNull();
        expect(seen.events).toContain("watched.txt");
      },
      60_000,
    );

    it.each(["dir", "recursive"] as const)(
      "by default, can't watch a worktree dir in %s mode",
      async (mode) => {
        const seen = await watchInSandbox({
          fsevents: false,
          mode,
          target: worktreeDir,
          file: inWorktree,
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
        writeFileSync(file, "start\n");

        const seen = await watchInSandbox({
          fsevents: false,
          mode,
          target: () => secret,
          file: () => file,
        });

        expect(seen.events).toStrictEqual([]);
        expect(seen.error).toMatch(/EPERM|EMFILE/u);
      },
      60_000,
    );

    it("by default, sees no path in a dir it can't read, watching / recursively", async () => {
      const file = path.join(secret, "secret.txt");
      writeFileSync(file, "start\n");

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
