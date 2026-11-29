import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PrivateDirs } from "./seatbeltSandbox.js";
import { sandboxSetup } from "./seatbeltSandbox.js";

let root: string;
let dirs: PrivateDirs;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "seatbelt-setup-")));
  dirs = { root, home: join(root, "home"), tmp: join(root, "tmp") };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const setup = (env: Record<string, string>) =>
  Effect.runPromise(
    sandboxSetup(
      { worktreePath: root, hostRepoPath: root, mounts: [], env },
      dirs,
      [],
    ).pipe(Effect.provide(NodeFileSystem.layer)),
  );

/** The `-D` keys whose value is `path`. */
const keysFor = (
  params: readonly (readonly [string, string])[],
  path: string,
): string[] => params.filter(([, v]) => v === path).map(([k]) => k);

describe("sandboxSetup (seatbelt())", () => {
  it("makes the sandbox's DEVELOPER_DIR readable, at its real path, and never writable (#1689)", async () => {
    const { policy } = await setup({ DEVELOPER_DIR: `${root}/./` });
    const keys = keysFor(policy.params, root);
    expect(keys.some((k) => k.startsWith("READ_"))).toBe(true);
    expect(keys.some((k) => k.startsWith("WRITE_"))).toBe(false);
  });

  it("points xcrun's cache at the private temp dir", async () => {
    const { env } = await setup({});
    expect(env["xcrun_db"]).toBe(join(dirs.tmp, "xcrun_db"));
  });

  it("keeps an xcrun_db the user sets", async () => {
    const { env } = await setup({ xcrun_db: "/somewhere/else" });
    expect(env["xcrun_db"]).toBe("/somewhere/else");
  });
});
