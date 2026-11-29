import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type * as ClackPrompts from "@clack/prompts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BindMountSandboxHandle } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  interactive,
} from "@ai-hero/sandcastle";

// interactive() asks for each prompt arg the caller left out. A key that
// Object.prototype also has (constructor, __proto__) is still asked for, and
// its answer reaches the agent.

const mockText = vi.fn<(...args: unknown[]) => unknown>();
vi.mock("@clack/prompts", async (importOriginal) => {
  const actual = await importOriginal<typeof ClackPrompts>();
  return { ...actual, text: (...args: unknown[]) => mockText(...args) };
});

const recordingSandbox = (received: string[][]) =>
  createBindMountSandboxProvider({
    name: "recording-interactive",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
      interactiveExec: async (args) => {
        received.push(args);
        return { exitCode: 0 };
      },
      copyFileIn: async () => undefined,
      copyFileOut: async () => undefined,
      close: async () => undefined,
    }),
  });

describe("interactive() prompt arg collection", () => {
  let repo = "";

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-interactive-args-"));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
    mockText.mockReset();
  });

  it.each(["__proto__", "constructor"])(
    "asks for a missing {{%s}} and uses the answer",
    async (key) => {
      mockText.mockResolvedValueOnce("Ada");
      const received: string[][] = [];
      const promptFile = path.join(repo, "prompt.md");
      writeFileSync(promptFile, `Hello {{${key}}}`);

      await interactive({
        agent: claudeCode("claude-opus-4-8", { captureSessions: false }),
        sandbox: recordingSandbox(received),
        cwd: repo,
        promptFile,
      });

      expect(mockText).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ message: `Enter value for {{${key}}}` }),
      );
      expect(received.at(-1)?.at(-1)).toBe("Hello Ada");
    },
  );
});
