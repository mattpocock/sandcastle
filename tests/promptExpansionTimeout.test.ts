import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BindMountSandboxHandle, Timeouts } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  createSandbox,
  createWorktree,
  interactive,
  run,
} from "@ai-hero/sandcastle";

// Each shell expression of a prompt template gets 30 seconds unless
// `timeouts.promptExpansionMs` says otherwise (#1877). The sandbox below runs
// the shell expression `wait-ms <n>` by waiting n milliseconds before it
// prints `waited`, and `hold` until the test releases it; any other command
// is the agent, which completes straight away.

const DEFAULT_PROMPT_EXPANSION_MS = 30_000;

const COMPLETE = "Done. <promise>COMPLETE</promise>";

const STREAM = [
  { type: "system", subtype: "init", session_id: "sess-prompt-expansion" },
  {
    type: "assistant",
    message: { content: [{ type: "text", text: COMPLETE }] },
  },
  { type: "result", subtype: "success", result: COMPLETE },
].map((event) => JSON.stringify(event));

const WAIT_MS = /^wait-ms (?<ms>\d+)$/u;

let holdStarted = false;
let releaseHold: () => void = () => undefined;

const sandbox = createBindMountSandboxProvider({
  name: "slow-shell-expressions",
  create: async (options): Promise<BindMountSandboxHandle> => ({
    worktreePath: options.worktreePath,
    exec: async (command, execOptions) => {
      const wait = WAIT_MS.exec(command);
      if (wait !== null) {
        // Real time, so it runs whether or not the clock is faked.
        await sleep(Number(wait.groups?.["ms"]));
        return { stdout: "waited\n", stderr: "", exitCode: 0 };
      }
      if (command === "hold") {
        holdStarted = true;
        await new Promise<void>((resolve) => {
          releaseHold = resolve;
        });
        return { stdout: "held\n", stderr: "", exitCode: 0 };
      }
      for (const line of STREAM) {
        execOptions?.onLine?.(line);
      }
      return { stdout: STREAM.join("\n"), stderr: "", exitCode: 0 };
    },
    interactiveExec: async () => ({ exitCode: 0 }),
    copyFileIn: async () => undefined,
    copyFileOut: async () => undefined,
    close: async () => undefined,
  }),
});

const agent = claudeCode("claude-opus-5-5", { captureSessions: false });

let repo = "";
let logDir = "";

const promptFileHolding = (expression: string): string => {
  const promptFile = path.join(logDir, "prompt.md");
  writeFileSync(promptFile, `Context:\n\n!\`${expression}\`\n\nSay hello.\n`);
  return promptFile;
};

const logging = () =>
  ({ type: "file", path: path.join(logDir, "run.log") }) as const;

beforeEach(() => {
  holdStarted = false;
  repo = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-prompt-timeout-")));
  logDir = realpathSync(mkdtempSync(path.join(tmpdir(), "prompt-timeout-")));
  const git = (...args: string[]): void => {
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      {
        cwd: repo,
        stdio: "ignore",
      },
    );
  };
  git("init", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# repo\n");
  git("add", ".");
  git("commit", "-m", "init");
});

afterEach(() => {
  releaseHold();
  rmSync(repo, { recursive: true, force: true });
  rmSync(logDir, { recursive: true, force: true });
});

/** Every entry point that expands a prompt template, given `timeouts`. */
const ENTRY_POINTS: readonly (readonly [
  string,
  (promptFile: string, timeouts: Timeouts) => Promise<unknown>,
])[] = [
  [
    "run()",
    async (promptFile, timeouts) =>
      run({
        agent,
        sandbox,
        cwd: repo,
        promptFile,
        branchStrategy: { type: "head" },
        logging: logging(),
        timeouts,
      }),
  ],
  [
    "interactive()",
    async (promptFile, timeouts) =>
      interactive({
        agent,
        sandbox,
        cwd: repo,
        promptFile,
        branchStrategy: { type: "head" },
        timeouts,
      }),
  ],
  [
    "createSandbox().run()",
    async (promptFile, timeouts) => {
      await using handle = await createSandbox({
        branch: "work",
        cwd: repo,
        sandbox,
        timeouts,
      });
      return await handle.run({ agent, promptFile, logging: logging() });
    },
  ],
  [
    "createSandbox().interactive()",
    async (promptFile, timeouts) => {
      await using handle = await createSandbox({
        branch: "work",
        cwd: repo,
        sandbox,
        timeouts,
      });
      return await handle.interactive({ agent, promptFile });
    },
  ],
  [
    "createWorktree().run()",
    async (promptFile, timeouts) => {
      await using worktree = await createWorktree({
        branchStrategy: { type: "branch", branch: "work" },
        cwd: repo,
        timeouts,
      });
      return await worktree.run({
        agent,
        sandbox,
        promptFile,
        logging: logging(),
      });
    },
  ],
  [
    "createWorktree().interactive()",
    async (promptFile, timeouts) => {
      await using worktree = await createWorktree({
        branchStrategy: { type: "branch", branch: "work" },
        cwd: repo,
        timeouts,
      });
      return await worktree.interactive({ agent, sandbox, promptFile });
    },
  ],
];

describe("timeouts.promptExpansionMs", () => {
  it.each(ENTRY_POINTS)(
    "%s fails a shell expression that runs past it, reporting the configured timeoutMs",
    async (_name, expand) => {
      const rejection = await expand(promptFileHolding("wait-ms 3000"), {
        promptExpansionMs: 100,
      }).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(rejection).toMatchObject({
        _tag: "PromptExpansionTimeoutError",
        timeoutMs: 100,
        expression: "wait-ms 3000",
      });
    },
  );

  it.each(ENTRY_POINTS)(
    "%s lets a shell expression finish within it",
    async (_name, expand) => {
      await expect(
        expand(promptFileHolding("wait-ms 50"), { promptExpansionMs: 4000 }),
      ).resolves.toBeDefined();
    },
  );
});

describe("timeouts.promptExpansionMs against the 30-second default", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Polls in real time: `node:timers/promises` is not faked. */
  const waitForHold = async (triesLeft = 400): Promise<void> => {
    if (holdStarted) {
      return;
    }
    if (triesLeft === 0) {
      throw new Error("the shell expression never started");
    }
    await sleep(25);
    return waitForHold(triesLeft - 1);
  };

  /** run() with a shell expression that takes `elapsedMs` of the faked clock. */
  const runTaking = async (elapsedMs: number, timeouts?: Timeouts) => {
    const pending = run({
      agent,
      sandbox,
      cwd: repo,
      promptFile: promptFileHolding("hold"),
      branchStrategy: { type: "head" },
      logging: logging(),
      ...(timeouts === undefined ? {} : { timeouts }),
    });
    // Handled here so a timeout during the wait is not an unhandled rejection.
    pending.catch(() => undefined);
    await waitForHold();
    await vi.advanceTimersByTimeAsync(elapsedMs);
    releaseHold();
    return pending;
  };

  it("still times out at 30 seconds when unset", async () => {
    const rejection = await runTaking(DEFAULT_PROMPT_EXPANSION_MS + 1).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(rejection).toMatchObject({
      _tag: "PromptExpansionTimeoutError",
      timeoutMs: DEFAULT_PROMPT_EXPANSION_MS,
    });
  }, 30_000);

  it("lets a shell expression run past 30 seconds when it allows it", async () => {
    const result = await runTaking(DEFAULT_PROMPT_EXPANSION_MS + 1, {
      promptExpansionMs: 120_000,
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
  }, 30_000);
});
