import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle/v1";
import { bwrap } from "@ai-hero/sandcastle/v1/sandboxes/bwrap";
import { bwrapSkipsHere } from "./helpers/localAgents.js";

// A v1 local sandbox's folder is deleted on close, and a process the sandbox
// started may still write to it then. So the host first moves the folder
// out from under it, and deletes it there.

/** Deletes `dir` however deep it goes, which Node's `rm` can't. */
const removeDeep = (dir: string): void => {
  spawnSync("rm", ["-rf", dir]);
};

describe.skipIf(bwrapSkipsHere())("a v1 local sandbox's folder", () => {
  let state = "";
  const originalState = process.env["XDG_STATE_HOME"];

  beforeEach(async () => {
    state = await mkdtemp(path.join(tmpdir(), "v1-fold-"));
    process.env["XDG_STATE_HOME"] = state;
  });

  afterEach(async () => {
    process.env["XDG_STATE_HOME"] = originalState;
    removeDeep(state);
  });

  it("is moved away before anything in it is deleted", async () => {
    const sandbox = await createSandbox({ provider: bwrap() });
    const folder = sandbox.native.stateDirectory;
    // Deeper than the longest path Node's `rm` takes, so deleting stops
    // partway, and what's left shows where the host was deleting. This
    // depends on Node's `rm` giving up past PATH_MAX: if a later Node deletes
    // it all, nothing is left under `.removing-*` and this test fails. It
    // never passes falsely.
    const made = await sandbox.exec(
      `node -e 'const fs = require("node:fs"); for (let i = 0; i < 300; i++) { fs.mkdirSync("a".repeat(16)); process.chdir("a".repeat(16)); } fs.writeFileSync("kept.txt", "kept")'`,
    );
    expect(made.exitCode).toBe(0);

    await sandbox.close().catch(() => undefined);

    const siblings = await readdir(path.dirname(folder));
    expect(existsSync(folder)).toBe(false);
    expect(
      siblings.filter((name) => name.startsWith(".removing-")),
    ).toHaveLength(1);
  }, 30_000);
});
