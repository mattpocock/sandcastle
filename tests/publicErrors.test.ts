import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BindMountSandboxHandle } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  createSandbox,
  createWorktree,
  CwdError,
  interactive,
  run,
} from "@ai-hero/sandcastle";

// The public entry points reject with Sandcastle's own error classes, so a
// caller can tell them apart with `instanceof` rather than by message text.

/** A sandbox that is never reached: each call fails before it starts. */
const unusedSandbox = createBindMountSandboxProvider({
  name: "unused",
  create: async (): Promise<BindMountSandboxHandle> => {
    throw new Error("the sandbox should not be created");
  },
});

const agent = claudeCode("claude-opus-4-8", { captureSessions: false });

describe("a cwd that does not exist", () => {
  let root = "";
  let missing = "";

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "e2e-public-errors-"));
    missing = path.join(root, "missing");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    [
      "run()",
      async () =>
        run({ agent, sandbox: unusedSandbox, cwd: missing, prompt: "Hi." }),
    ],
    [
      "interactive()",
      async () =>
        interactive({
          agent,
          sandbox: unusedSandbox,
          cwd: missing,
          prompt: "Hi.",
        }),
    ],
    [
      "createSandbox()",
      async () =>
        createSandbox({ branch: "work", sandbox: unusedSandbox, cwd: missing }),
    ],
    [
      "createWorktree()",
      async () =>
        createWorktree({
          branchStrategy: { type: "branch", branch: "work" },
          cwd: missing,
        }),
    ],
  ])("%s rejects with a CwdError", async (_, call) => {
    const error: unknown = await call().then(
      () => "resolved",
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(CwdError);
    expect(error).toMatchObject({ _tag: "CwdError", cwd: missing });
  });
});
