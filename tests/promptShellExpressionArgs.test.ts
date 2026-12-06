import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AgentProvider, PromptArgs } from "@ai-hero/sandcastle";
import { claudeCode, run } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

// Prompt arguments inside a `` !`command` `` shell expression (issue #1516).
// Each shell expression runs a real `node` that prints the argv it was given,
// through noSandbox: `sh -c` on Linux and macOS, the Windows exec path on
// Windows. The agent is a real provider whose command is swapped for a
// harmless `echo`, and it records the expanded prompt it was handed.

/** Prints the arguments after the script as a JSON array. */
const PRINT_ARGV = String.raw`node -e "process.stdout.write(JSON.stringify(process.argv.slice(1)))"`;

const Argv = z.array(z.string());

/** Values a shell would split, expand or choke on if they landed unquoted. */
const AWKWARD_VALUES = [
  "has spaces in it",
  "single ' quote",
  'double " quote',
  "mixed 'single' and \"double\"",
  "$HOME and $(echo expanded) and $((1 + 1))",
  "glob * and ? and [ab]",
  "semicolon; and && and | pipe",
  "two\nlines",
  String.raw`back\slash`,
  "100% & ^ !bang!",
  "",
];

describe("run() with prompt arguments inside shell expressions", () => {
  let repo = "";
  let received: string[] = [];

  const recordingAgent: AgentProvider = {
    ...claudeCode("claude-opus-4-8", { captureSessions: false }),
    buildPrintCommand: ({ prompt }) => {
      received.push(prompt);
      return { command: "echo done" };
    },
  };

  /** Runs `template` as a promptFile and returns the prompt the agent got. */
  const expand = async (
    template: string,
    promptArgs: PromptArgs,
  ): Promise<string> => {
    const promptFile = path.join(repo, "prompt.md");
    writeFileSync(promptFile, template);
    await run({
      agent: recordingAgent,
      sandbox: noSandbox(),
      cwd: repo,
      promptFile,
      promptArgs,
      branchStrategy: { type: "head" },
      logging: { type: "file", path: path.join(repo, "run.log") },
    });
    const [prompt] = received;
    assert.isDefined(prompt);
    return prompt;
  };

  /** The argv `PRINT_ARGV` printed, from a prompt that is only its output. */
  const printedArgv = async (
    template: string,
    promptArgs: PromptArgs,
  ): Promise<string[]> =>
    Argv.parse(JSON.parse(await expand(template, promptArgs)));

  beforeEach(() => {
    received = [];
    repo = realpathSync(mkdtempSync(path.join(tmpdir(), "e2e-shell-args-")));
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "init");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it.each(AWKWARD_VALUES)(
    "hands the command %j as exactly one argument",
    async (value) => {
      const argv = await printedArgv(`!\`${PRINT_ARGV} {{VALUE}}\``, {
        VALUE: value,
      });

      expect(argv).toStrictEqual([value]);
    },
  );

  it("keeps a placeholder the template already quotes as one argument", async () => {
    const value = String.raw`it's "$HOME" and $(whoami) \ here`;
    const argv = await printedArgv(
      `!\`${PRINT_ARGV} "{{VALUE}}" '{{VALUE}}' --flag={{VALUE}}\``,
      { VALUE: value },
    );

    expect(argv).toStrictEqual([value, value, `--flag=${value}`]);
  });

  it("leaves a plain value bare, so a command cmd.exe runs on Windows still gets it", async () => {
    const prompt = await expand("!`echo {{BRANCH}}`", {
      BRANCH: "fix/1516-quote_args",
    });

    expect(prompt).toBe("fix/1516-quote_args");
  });

  it("leaves a value outside a shell expression as written", async () => {
    const value = 'it\'s "quoted" & $HOME';
    const prompt = await expand(
      "Title: {{VALUE}}\n<!-- not run: !`echo {{VALUE}}` -->",
      { VALUE: value },
    );

    expect(prompt).toBe(
      `Title: ${value}\n<!-- not run: !\`echo ${value}\` -->`,
    );
  });
});
