import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BindMountSandboxHandle } from "@ai-hero/sandcastle";
import {
  claudeCode,
  createBindMountSandboxProvider,
  run,
} from "@ai-hero/sandcastle";

// The token a GitHub workflow gets from a `permissions` block with only
// `contents` and `pull-requests` (or a fine-grained token with only those)
// can't read checks or workflow runs. A prompt's shell expressions all run
// before the agent starts, and one failing command aborts the run (#1551).
// expandUnderLeastPrivilegeGh runs a prompt file's real expansion against a
// stand-in `gh` that refuses what such a token can't read.

/**
 * Splits a shell command into words, honouring single and double quotes.
 * Enough for the `gh` calls in prompts; stops at the first pipe or `&&`.
 */
const words = (command: string): string[] => {
  const result: string[] = [];
  for (const match of command.matchAll(
    /'(?<single>[^']*)'|"(?<double>[^"]*)"|(?<bare>\S+)/gu,
  )) {
    const { single, double, bare } = match.groups ?? {};
    const word = single ?? double ?? bare ?? "";
    if (bare !== undefined && ["|", "&&", "||", ";"].includes(word)) {
      break;
    }
    result.push(word);
  }
  return result;
};

/**
 * The fields `gh` asks GitHub for when no `--json` list is given. Each
 * includes `statusCheckRollup` (cli/cli pkg/cmd/pr/view/view.go and
 * pkg/cmd/pr/status/status.go), which resolves through check suites and
 * workflow runs.
 */
const DEFAULT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "pr view": ["number", "title", "body", "state", "statusCheckRollup"],
  "pr status": ["number", "title", "state", "statusCheckRollup"],
};

/** Fields that need `checks: read` and `actions: read`. */
const CHECK_FIELDS: ReadonlySet<string> = new Set(["statusCheckRollup"]);

/** Commands that read checks or workflow runs whatever fields they ask for. */
const CHECK_COMMANDS: ReadonlySet<string> = new Set(["pr checks", "run"]);

/** `gh` under a token with only `contents` and `pull-requests`. */
const leastPrivilegeGh = (
  args: readonly string[],
): { stdout: string; stderr: string; exitCode: number } => {
  const command = args.slice(0, 2).join(" ");
  const jsonAt = args.indexOf("--json");
  const fields =
    jsonAt === -1
      ? (DEFAULT_FIELDS[command] ?? [])
      : (args[jsonAt + 1] ?? "").split(",");
  const denied =
    CHECK_COMMANDS.has(command) ||
    CHECK_COMMANDS.has(args[0] ?? "") ||
    fields.some((field) => CHECK_FIELDS.has(field));
  return denied
    ? {
        stdout: "",
        stderr: "GraphQL: Resource not accessible by integration",
        exitCode: 1,
      }
    : { stdout: jsonAt === -1 ? "gh output" : "[]", stderr: "", exitCode: 0 };
};

const DONE = JSON.stringify({
  type: "result",
  subtype: "success",
  result: "<promise>COMPLETE</promise>",
});

/**
 * Runs `gh` commands through the stand-in and every other command as a
 * no-op, and records the prompt the agent is handed on stdin.
 */
const leastPrivilegeSandbox = (received: string[]) =>
  createBindMountSandboxProvider({
    name: "least-privilege-gh",
    create: async (options): Promise<BindMountSandboxHandle> => ({
      worktreePath: options.worktreePath,
      exec: async (command, execOptions) => {
        if (execOptions?.stdin !== undefined) {
          received.push(execOptions.stdin);
          execOptions.onLine?.(DONE);
          return { stdout: DONE, stderr: "", exitCode: 0 };
        }
        const [program, ...args] = words(command);
        return program === "gh"
          ? leastPrivilegeGh(args)
          : { stdout: "", stderr: "", exitCode: 0 };
      },
      copyFileIn: async () => undefined,
      copyFileOut: async () => undefined,
      close: async () => undefined,
    }),
  });

/** A value for each `{{KEY}}` in the prompt Sandcastle doesn't fill itself. */
const argsFor = (prompt: string): Record<string, string> =>
  Object.fromEntries(
    [...prompt.matchAll(/\{\{\s*(?<key>[A-Za-z_]\w*)\s*\}\}/gu)]
      .map((match) => match.groups?.["key"] ?? "")
      .filter((key) => key !== "SOURCE_BRANCH" && key !== "TARGET_BRANCH")
      .map((key) => [key, "1"]),
  );

/**
 * Runs `promptFile` through run() in a throwaway repo, under the stand-in
 * `gh`, with "1" for each of its `{{KEY}}` placeholders. Resolves with the
 * prompt the agent was handed; rejects as run() does when a shell expression
 * fails.
 */
export const expandUnderLeastPrivilegeGh = async (
  promptFile: string,
): Promise<string | undefined> => {
  const repo = mkdtempSync(path.join(tmpdir(), "least-privilege-gh-"));
  try {
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    };
    git("init", "-b", "main");
    git("commit", "--allow-empty", "-m", "init");
    const received: string[] = [];
    await run({
      agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
      sandbox: leastPrivilegeSandbox(received),
      cwd: repo,
      branchStrategy: { type: "head" },
      logging: { type: "file", path: path.join(repo, "run.log") },
      promptFile,
      promptArgs: argsFor(readFileSync(promptFile, "utf8")),
    });
    return received[0];
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
};
