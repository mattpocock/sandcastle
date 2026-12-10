import { NodeContext, NodeFileSystem } from "@effect/platform-node";
import {
  appendFileSync,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
} from "node:fs";
import path, { join } from "node:path";
import { styleText } from "node:util";
import { Effect, Layer } from "effect";
import { unwrapping } from "./unwrapped.js";
import { resolveCwd } from "./resolveCwd.js";
import {
  assertForkSupported,
  assertResumeSessionExists,
} from "./resumePrecheck.js";
import type { AgentProvider } from "./AgentProvider.js";
import { ClackDisplay, Display, FileDisplay } from "./Display.js";
import type { Severity } from "./Display.js";
import { orchestrate } from "./Orchestrator.js";
import type { IterationResult, OrchestrateResult } from "./Orchestrator.js";
import { resolvePrompt } from "./PromptResolver.js";
import {
  WorktreeDockerSandboxFactory,
  SandboxConfig,
} from "./SandboxFactory.js";
import type { SandboxProvider, BranchStrategy } from "./SandboxProvider.js";
import { resolveEnv } from "./EnvResolver.js";
import { formatErrorMessage } from "./ErrorHandler.js";
import { agentStreamEmitterLayer } from "./AgentStreamEmitter.js";
import type { AgentStreamEvent } from "./AgentStreamEmitter.js";
import type { SandboxHooks } from "./SandboxLifecycle.js";
import { mergeProviderEnv } from "./mergeProviderEnv.js";
import { generateTempBranchName, getCurrentBranch } from "./WorktreeManager.js";
import {
  substitutePromptArgs,
  validateNoArgsWithInlinePrompt,
  validateNoBuiltInArgOverride,
  BUILT_IN_PROMPT_ARG_KEYS,
} from "./PromptArgumentSubstitution.js";
import type { PromptArgs } from "./PromptArgumentSubstitution.js";
import type {
  OutputDefinition,
  OutputObjectDefinition,
  OutputStringDefinition,
} from "./Output.js";
import { StructuredOutputError } from "./Output.js";
import type { PromptError } from "./errors.js";
import { extractStructuredOutput } from "./extractStructuredOutput.js";
import { validateTimeoutOptions } from "./validateTimeouts.js";
import { buildContextWindowLines } from "./ContextWindow.js";

/** Runs an Effect, rejecting with its own error (not a `FiberFailure`). */
const runPromise = unwrapping(Effect.runPromise);

/**
 * Build the token-efficient feedback prompt sent to the agent when retrying
 * structured output. The agent has already done the work in the resumed
 * session — the only ask is to re-emit a corrected tag.
 *
 * @internal
 */
const describeParserCause = (cause: unknown): string => {
  if (cause === undefined) {
    return "(no parser detail)";
  }
  if (typeof cause === "string") {
    return cause;
  }
  return JSON.stringify(cause, null, 2);
};

export const buildStructuredOutputRetryFeedback = (
  error: StructuredOutputError,
  retriesRemaining: number,
): string => {
  const raw = error.rawMatched ?? "(no matching tag was emitted)";
  const cause = describeParserCause(error.cause);

  return `Your previous response did not produce valid structured output.

Retries remaining after this attempt: ${retriesRemaining}.

Problem:
${error.message}

Parser detail:
${cause}

Previous matched output:
${raw}

Emit only a corrected <${error.tag}> block. Do not change files or run commands.`;
};

/** Default maximum number of iterations for a run. */
export const DEFAULT_MAX_ITERATIONS = 1;

/** Replace characters that are invalid or problematic in file paths with dashes. */
export const sanitizeBranchForFilename = (branch: string): string =>
  branch.replaceAll(/[/\\:*?"<>|]/gu, "-");

export interface FileDisplayStartupOptions {
  readonly logPath: string;
  readonly agentName?: string;
  readonly branch?: string;
  /** Resolved host repo directory. When it differs from `process.cwd()`, the
   *  log-file hint is printed as an absolute path so it can be pasted into any
   *  terminal. When it equals `process.cwd()` (or is omitted), a relative path
   *  is printed instead. */
  readonly hostRepoDir?: string;
}

/**
 * Print the startup message to the terminal when using file-based logging.
 * Uses styleText for lightweight bold/dim styling — does not use Clack.
 */
export const printFileDisplayStartup = (
  options: FileDisplayStartupOptions,
): void => {
  const name = options.agentName ?? "Agent";
  const label = styleText("bold", `[${name}]`);
  const branchPart =
    options.branch !== undefined && options.branch !== ""
      ? ` on branch ${options.branch}`
      : "";
  const hostRepoDir = options.hostRepoDir ?? process.cwd();
  const displayLogPath =
    hostRepoDir === process.cwd()
      ? path.relative(process.cwd(), options.logPath)
      : options.logPath;
  console.log(`${label} Started${branchPart}`);
  console.log(styleText("dim", `  tail -f ${displayLogPath}`));
};

/**
 * Build the log filename for a run.
 * When a targetBranch is provided (temp branch mode), prefixes the filename
 * with the sanitized target branch name so developers can identify which
 * branch the run was targeting: `<targetBranch>-<resolvedBranch>.log`
 * When no targetBranch, uses just the resolved branch: `<resolvedBranch>.log`
 * When a name is provided, appends it to avoid collisions in multi-agent workflows.
 */
export const buildLogFilename = (
  resolvedBranch: string,
  targetBranch?: string,
  name?: string,
): string => {
  const sanitized = sanitizeBranchForFilename(resolvedBranch);
  // One dash per UTF-16 unit, as before the `u` flag on the regex below.
  const nameSuffix =
    name !== undefined && name !== ""
      ? `-${name.toLowerCase().replaceAll(/[^a-z0-9_.-]/gu, (char) => "-".repeat(char.length))}`
      : "";
  if (targetBranch !== undefined && targetBranch !== "") {
    return `${sanitizeBranchForFilename(targetBranch)}-${sanitized}${nameSuffix}.log`;
  }
  return `${sanitized}${nameSuffix}.log`;
};

export interface RunSummaryRowsOptions {
  readonly name?: string;
  readonly agentName: string;
  readonly sandboxName: string;
  readonly maxIterations: number;
  readonly branch: string;
}

/**
 * Build the summary rows for a run, used in both terminal mode and
 * log-to-file mode. When a custom name is provided it appears as the
 * Agent value instead of the internal provider name.
 */
export const buildRunSummaryRows = (
  options: RunSummaryRowsOptions,
): Record<string, string> => ({
  Agent: options.name ?? options.agentName,
  Sandbox: options.sandboxName,
  "Max iterations": String(options.maxIterations),
  Branch: options.branch,
});

/**
 * Build the completion status message for a run, used in both terminal mode
 * and log-to-file mode to record the final outcome.
 */
export const buildCompletionMessage = (
  completionSignal: string | undefined,
  iterationsRun: number,
): { readonly message: string; readonly severity: Severity } => {
  if (completionSignal !== undefined) {
    return {
      message: `Run complete: agent finished after ${iterationsRun} iteration(s).`,
      severity: "success",
    };
  }
  return {
    message: `Run complete: reached ${iterationsRun} iteration(s) without completion signal.`,
    severity: "warn",
  };
};

export { buildContextWindowLines } from "./ContextWindow.js";

/**
 * Controls where Sandcastle writes iteration progress and agent output.
 * Use `"file"` (log-to-file mode) to write to a log file on disk, or
 * `"stdout"` (terminal mode) to render an interactive UI in the terminal.
 */
export type LoggingOption =
  /** Write progress and agent output to a log file at the given path (log-to-file mode). */
  | {
      readonly type: "file";
      readonly path: string;
      /**
       * Optional callback invoked for each agent stream event (text chunk,
       * tool call, or raw stdout line) in addition to being written to the
       * log file. Intended for forwarding the agent's output stream to
       * external observability systems. Errors thrown by the callback are
       * swallowed.
       */
      readonly onAgentStreamEvent?: (event: AgentStreamEvent) => void;
      /**
       * When `true`, every raw stdout line the agent emits is appended
       * verbatim to the same log file at `path`, in real time. Includes
       * lines the provider's stream parser would otherwise drop (e.g.
       * tool-use blocks for unrecognised tools). Intended for debugging
       * stuck or unexpected agent behavior — note that the raw JSON is
       * interleaved with the human-readable log output. Default: `false`.
       */
      readonly verbose?: boolean;
    }
  /** Render progress and agent output as an interactive UI in the terminal (terminal mode). */
  | {
      readonly type: "stdout";
      /**
       * When `true`, every raw stdout line the agent emits is written
       * verbatim to `process.stdout`, in real time. Includes lines the
       * provider's stream parser would otherwise drop. Intended for
       * debugging stuck or unexpected agent behavior. Note: the raw output
       * is interleaved with the interactive terminal UI. Default: `false`.
       */
      readonly verbose?: boolean;
    };

/**
 * Build the agent-stream event handler for a resolved logging option.
 *
 * Composes the user-provided `onAgentStreamEvent` callback (file mode only)
 * with the verbose raw-line sink: the log file at `path` for file mode, or
 * `process.stdout` for stdout mode. Returns `undefined` when neither
 * verbose mode nor a user callback is set.
 *
 * Raw lines are written synchronously to honor the `onLine` real-time
 * contract — the debugger needs each line as soon as the agent emits it.
 *
 * @internal
 */
export const buildAgentStreamHandler = (
  logging: LoggingOption,
): ((event: AgentStreamEvent) => void) | undefined => {
  const userHandler =
    logging.type === "file" ? logging.onAgentStreamEvent : undefined;
  const verboseSink =
    logging.verbose === true ? buildVerboseRawLineSink(logging) : undefined;
  if (!userHandler && !verboseSink) {
    return undefined;
  }
  return (event) => {
    if (userHandler) {
      try {
        userHandler(event);
      } catch {
        // Swallow — a broken forwarder must not stop the verbose sink.
      }
    }
    if (verboseSink && event.type === "raw") {
      verboseSink(event.line);
    }
  };
};

/**
 * Whether the file's last byte is something other than a newline. The log file
 * has two writers: FileDisplay streams agent prose as chunks with no trailing
 * newline, and the verbose sink appends raw lines. Reading the file's actual
 * tail lets the sink start each raw line on a fresh line without sharing state
 * with FileDisplay. A missing or empty file counts as "not mid-line".
 */
const fileEndsMidLine = (filePath: string): boolean => {
  let fd: number | undefined;
  try {
    fd = openSync(filePath, "r");
    const { size } = fstatSync(fd);
    if (size === 0) {
      return false;
    }
    const lastByte = Buffer.alloc(1);
    readSync(fd, lastByte, 0, 1, size - 1);
    return lastByte[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
};

const buildVerboseRawLineSink = (
  logging: LoggingOption,
): ((line: string) => void) => {
  if (logging.type === "file") {
    const logPath = logging.path;
    // Ensure the directory exists; the FileDisplay layer creates it for the
    // primary log file but it hasn't necessarily run by the time the first
    // raw line is flushed.
    try {
      mkdirSync(path.dirname(logPath), { recursive: true });
    } catch {
      // Swallow — appendFileSync below will surface any real I/O error.
    }
    return (line) => {
      try {
        const prefix = fileEndsMidLine(logPath) ? "\n" : "";
        appendFileSync(logPath, `${prefix + line}\n`);
      } catch {
        // Swallow — verbose-mode I/O errors must not kill the run.
      }
    };
  }
  return (line) => {
    process.stdout.write(`${line}\n`);
  };
};

/** Override default timeouts for built-in lifecycle steps. Unset keys keep their defaults. */
export interface Timeouts {
  /**
   * Timeout (ms) for creating the worktree: a full checkout of the source
   * branch, which a slow disk or large files can make slow. Also bounds the
   * prune of stale worktrees that runs first. Default: 30_000.
   */
  readonly worktreeCreationMs?: number;
  /** Timeout (ms) for the host-side copy of `copyToWorktree` paths into the worktree. Default: 60_000. */
  readonly copyToWorktreeMs?: number;
  /** Timeout (ms) for each in-sandbox git setup command (safe.directory, user.name/email, branch discovery). Default: 10_000. */
  readonly gitSetupMs?: number;
  /** Timeout (ms) for collecting the commits produced during the run. Default: 30_000. */
  readonly commitCollectionMs?: number;
  /** Timeout (ms) for merging the temp branch back to the host branch (merge-to-head strategy). Default: 30_000. */
  readonly mergeToHostMs?: number;
  /** Timeout (ms) for each shell expression of a prompt template. Default: 30_000. */
  readonly promptExpansionMs?: number;
}

export interface RunOptions<A extends AgentProvider = AgentProvider> {
  /** Agent provider to use (e.g. claudeCode("opus")) */
  readonly agent: A;
  /** Sandbox provider (e.g. docker({ imageName: "sandcastle:myrepo" })). */
  readonly sandbox: SandboxProvider;
  /**
   * Host repo directory. Replaces `process.cwd()` as the anchor for
   * `.sandcastle/worktrees/`, `.sandcastle/.env`, `.sandcastle/logs/`,
   * `.sandcastle/patches/`, and git operations.
   *
   * - Relative paths are resolved against `process.cwd()`.
   * - Absolute paths are used as-is.
   * - Defaults to `process.cwd()` when omitted.
   */
  readonly cwd?: string;
  /** Inline prompt string (mutually exclusive with promptFile) */
  readonly prompt?: string;
  /**
   * Path to a prompt file (mutually exclusive with prompt).
   *
   * **Note:** `promptFile` is always resolved against `process.cwd()`, not
   * against the `cwd` option. If you set a custom `cwd`, pass an absolute
   * `promptFile` to avoid ambiguity.
   */
  readonly promptFile?: string;
  /** Maximum iterations to run (default: 1) */
  readonly maxIterations?: number;
  /** Lifecycle hooks grouped by execution location (host or sandbox). */
  readonly hooks?: SandboxHooks;
  /** Key-value map for {{KEY}} placeholder substitution in prompts */
  readonly promptArgs?: PromptArgs;
  /** Logging mode (default: { type: 'file' } with auto-generated path under .sandcastle/logs/) */
  readonly logging?: LoggingOption;
  /** Substring(s) the agent emits to stop the iteration loop early. Matched via `includes` against agent output. (default: `"<promise>COMPLETE</promise>"`) */
  readonly completionSignal?: string | string[];
  /** Idle timeout in seconds. If the agent produces no output for this long, it fails. Default: 600 (10 minutes) */
  readonly idleTimeoutSeconds?: number;
  /**
   * Grace window in seconds after a completion signal is observed in the
   * agent's output. The agent process is expected to exit shortly after
   * emitting the signal; if it does not (typically because a spawned child —
   * a `gh`/git subprocess or long-lived MCP server — keeps stdout open),
   * Sandcastle force-completes the iteration with a warning. Resets on every
   * subsequent output line so trailing data (token-usage events, terminal
   * `result` events, structured-output tags) is still captured. Independent
   * of `idleTimeoutSeconds`. Default: 60.
   */
  readonly completionTimeoutSeconds?: number;
  /** Optional name for the run, shown as a prefix in log output */
  readonly name?: string;
  /** Paths relative to the host repo root to copy into the worktree before sandbox start. */
  readonly copyToWorktree?: string[];
  /** Branch strategy — controls how the agent's changes relate to branches.
   * Defaults to { type: "head" } for bind-mount providers and { type: "merge-to-head" } for isolated providers. */
  readonly branchStrategy?: BranchStrategy;
  /** Resume a prior Claude Code session by ID. The session JSONL must exist on the host. Incompatible with maxIterations > 1. */
  readonly resumeSession?: string;
  /**
   * When true alongside `resumeSession`, fork the session instead of mutating
   * it. The parent session JSONL is left intact and the agent writes a new
   * session under a fresh id. Exposed as the public `.fork()` method on
   * `RunResult` rather than as a stand-alone caller option — see ADR 0018.
   *
   * @internal
   */
  readonly forkSession?: boolean;
  /**
   * An `AbortSignal` that cancels the run when aborted.
   *
   * - If `signal.aborted` is already `true` at entry, `run()` rejects
   *   immediately without doing any setup work.
   * - Aborting mid-iteration kills the in-flight agent subprocess.
   * - Phase boundaries (between iterations) also check the signal.
   * - The rejected promise surfaces `signal.reason` via
   *   `signal.throwIfAborted()` — no Sandcastle-specific wrapping.
   * - The worktree is preserved on disk after abort, even when it has no
   *   uncommitted changes, and its path is printed to stderr.
   */
  readonly signal?: AbortSignal;
  /** Override default timeouts for built-in lifecycle steps. Unset keys keep their defaults. */
  readonly timeouts?: Timeouts;
  /**
   * Structured output definition. When provided, the agent's stdout is
   * scanned for the configured XML tag after the iteration completes, and the
   * result is parsed/validated and returned on `RunResult.output`.
   *
   * Use `Output.object({ tag, schema })` for JSON+schema or
   * `Output.string({ tag })` for raw string extraction.
   *
   * Constraints:
   * - `maxIterations` must be `1` (the default).
   * - The resolved prompt must contain the configured opening tag literal.
   *
   * See ADR 0010 for design rationale.
   */
  readonly output?: OutputDefinition;
}

export type { IterationResult, IterationUsage } from "./Orchestrator.js";
export type { ContextWindow } from "./ContextWindow.js";

export type ResumeRunResultOptions = Omit<
  RunOptions,
  | "agent"
  | "sandbox"
  | "prompt"
  | "promptFile"
  | "resumeSession"
  | "forkSession"
  | "maxIterations"
>;

export interface RunResult {
  /** Per-iteration results (use `iterations.length` for the count). */
  readonly iterations: IterationResult[];
  /** The matched completion signal string, or undefined if no signal fired before the iteration limit. */
  readonly completionSignal?: string;
  /** Combined stdout output from all agent iterations. */
  readonly stdout: string;
  /** List of commits made by the agent during the run, each identified by its SHA. */
  readonly commits: { sha: string }[];
  /** The branch name the agent worked on inside the sandbox. */
  readonly branch: string;
  /** Path to the log file, if logging was drained to a file. */
  readonly logFilePath?: string;
  /** Host path to the preserved worktree, set when the run succeeded but the worktree had uncommitted changes, or git couldn't check it or remove it. */
  readonly preservedWorktreePath?: string;
  /** Continue the last captured agent session for exactly one iteration.
   *  Present only when the provider supports resume (`sessionStorage` populated).
   *  `output` and `promptArgs` are not inherited: pass `output` again to get
   *  structured output from the follow-up (its prompt must contain the tag). */
  readonly resume?: (
    prompt: string,
    options?: ResumeRunResultOptions,
  ) => Promise<RunResult>;
  /**
   * Fork the last captured agent session for exactly one iteration: the
   * parent session JSONL is left intact and the child run gets its own
   * session id, enabling fan-out patterns where multiple children diverge
   * from a single parent. Present only when the provider supports resume
   * (`sessionStorage` populated).
   *
   * Sessions only: fork isolates the agent session, not the branch or
   * sandbox. Safe concurrent fan-out (`Promise.all([r.fork(a), r.fork(b)])`)
   * requires the caller to give each fork a distinct `branch` — `head` and
   * `merge-to-head` are not safe for concurrent forks. See ADR 0018.
   *
   * Like `resume`, `output` and `promptArgs` are not inherited.
   */
  readonly fork?: (
    prompt: string,
    options?: ResumeRunResultOptions,
  ) => Promise<RunResult>;
}

/** Fails when the branch strategy can't be used with the other options. */
const validateBranchOptions = (
  options: RunOptions,
  branchType: BranchStrategy["type"],
): void => {
  // Validate: head strategy is not supported with isolated providers
  if (branchType === "head" && options.sandbox.tag === "isolated") {
    throw new Error(
      "head branch strategy is not supported with isolated providers",
    );
  }

  // Validate: copyToWorktree is incompatible with head strategy
  if (
    branchType === "head" &&
    options.copyToWorktree &&
    options.copyToWorktree.length > 0
  ) {
    throw new Error(
      "copyToWorktree is not supported with head branch strategy. " +
        "In head mode the host working directory is bind-mounted directly.",
    );
  }
};

/** Fails on an impossible resume/fork combination; whether this run resumes. */
const validateSessionOptions = (
  options: RunOptions,
  maxIterations: number,
): boolean => {
  const isResuming =
    options.resumeSession !== undefined && options.resumeSession !== "";

  // Validate: resumeSession + maxIterations > 1 is not allowed
  if (isResuming && maxIterations > 1) {
    throw new Error(
      "resumeSession cannot be combined with maxIterations > 1. " +
        "Resume applies to iteration 1 only; multi-iteration resume semantics are not supported.",
    );
  }

  // Validate: forkSession only makes sense alongside resumeSession.
  // It is wired internally by RunResult.fork() and never set on its own.
  if (options.forkSession === true && !isResuming) {
    throw new Error(
      "forkSession requires resumeSession. " +
        "Use RunResult.fork(prompt) to fork the last captured session.",
    );
  }
  if (options.forkSession === true) {
    assertForkSupported(options.agent);
  }
  return isResuming;
};

/** Fails on unusable structured-output options; the output retry budget. */
const validateOutputOptions = (
  options: RunOptions,
  maxIterations: number,
): number => {
  // Validate: output requires maxIterations === 1
  if (options.output && maxIterations !== 1) {
    throw new Error(
      "output requires maxIterations to be 1. " +
        "Structured output is only supported for single-iteration runs.",
    );
  }

  // Validate: output.maxRetries requires a provider that supports session
  // resumption. Fail at the earliest possible point — the issue is fully
  // determined by the inputs to run() and does not depend on the agent's
  // output. See issue #825.
  const outputMaxRetries = options.output?.maxRetries ?? 0;
  if (outputMaxRetries < 0 || !Number.isInteger(outputMaxRetries)) {
    throw new Error(
      "output.maxRetries must be a non-negative integer. " +
        `Received: ${outputMaxRetries}`,
    );
  }
  if (outputMaxRetries > 0 && !options.agent.sessionStorage) {
    throw new Error(
      `output.maxRetries requires an agent provider that supports session resumption. ` +
        `The "${options.agent.name}" provider does not. ` +
        `Use an agent provider that supports resume, or set maxRetries to 0.`,
    );
  }
  return outputMaxRetries;
};

/**
 * The prompt the agent gets. Inline prompts pass through to the agent
 * literally — no substitution, no built-in arg injection. Guard against
 * silently ignoring promptArgs.
 */
const buildAgentPrompt = (input: {
  readonly rawPrompt: string;
  readonly isInlinePrompt: boolean;
  readonly userArgs: PromptArgs;
  readonly sourceBranch: string;
  readonly targetBranch: string;
}): Effect.Effect<string, PromptError, Display> =>
  Effect.gen(function* () {
    if (input.isInlinePrompt) {
      yield* validateNoArgsWithInlinePrompt(input.userArgs);
      return input.rawPrompt;
    }
    yield* validateNoBuiltInArgOverride(input.userArgs);
    const effectiveArgs = {
      SOURCE_BRANCH: input.sourceBranch,
      TARGET_BRANCH: input.targetBranch,
      ...input.userArgs,
    };
    const builtInArgKeysSet = new Set<string>(BUILT_IN_PROMPT_ARG_KEYS);
    return yield* substitutePromptArgs(
      input.rawPrompt,
      effectiveArgs,
      builtInArgKeysSet,
    );
  });

/** Shows how the run ended and how full each iteration's context window got. */
const reportRunEnd = (
  result: OrchestrateResult,
): Effect.Effect<void, never, Display> =>
  Effect.gen(function* () {
    const d = yield* Display;
    const completion = buildCompletionMessage(
      result.completionSignal,
      result.iterations.length,
    );
    yield* d.status(completion.message, completion.severity);

    for (const line of buildContextWindowLines(result.iterations)) {
      yield* d.text(line);
    }
  });

/**
 * A follow-up run on the last iteration's session: `resume` continues it,
 * `fork` continues a copy.
 */
const followUpRun =
  (options: RunOptions, result: OrchestrateResult, kind: "resume" | "fork") =>
  async (
    followUpPrompt: string,
    followUpOptions?: ResumeRunResultOptions,
  ): Promise<RunResult> => {
    const lastIteration = result.iterations.at(-1);
    if (
      lastIteration?.sessionId === undefined ||
      lastIteration.sessionId === ""
    ) {
      throw new Error(`Cannot ${kind}: no sessionId was captured`);
    }
    return run({
      ...options,
      // The follow-up prompt is inline: drop the template's arguments.
      promptArgs: undefined,
      // The follow-up prompt is new: structured output is opt-in per call.
      output: undefined,
      ...followUpOptions,
      prompt: followUpPrompt,
      promptFile: undefined,
      maxIterations: 1,
      resumeSession: lastIteration.sessionId,
      ...(kind === "fork" ? { forkSession: true } : {}),
    });
  };

/** The host repo dir; when resuming, also checks the session file exists there. */
const resolveRunHostRepoDir = async (
  options: RunOptions,
  isResuming: boolean,
): Promise<string> => {
  const hostRepoDir = await runPromise(
    resolveCwd(options.cwd).pipe(Effect.provide(NodeContext.layer)),
  );
  // Validate: resumeSession file must exist on the host
  if (isResuming && options.resumeSession !== undefined) {
    await assertResumeSessionExists({
      provider: options.agent,
      sandboxTag: options.sandbox.tag,
      hostRepoDir,
      resumeSession: options.resumeSession,
    });
  }
  return hostRepoDir;
};

/** Explicit branch strategy, else merge-to-head for isolated providers, else head. */
const resolveBranchStrategy = (options: RunOptions): BranchStrategy =>
  options.branchStrategy ??
  (options.sandbox.tag === "isolated"
    ? { type: "merge-to-head" }
    : { type: "head" });

/** The prompt text and whether it was inline, with the output tag checked. */
const resolveRunPrompt = async (
  options: RunOptions,
): Promise<{
  readonly rawPrompt: string;
  readonly isInlinePrompt: boolean;
}> => {
  const resolved = await runPromise(
    resolvePrompt({
      prompt: options.prompt,
      promptFile: options.promptFile,
    }).pipe(Effect.provide(NodeContext.layer)),
  );
  // Validate: output tag must appear in the resolved prompt
  if (options.output && !resolved.text.includes(`<${options.output.tag}>`)) {
    throw new Error(
      `output tag <${options.output.tag}> not found in the resolved prompt. ` +
        "The caller must instruct the agent to emit the configured tag.",
    );
  }
  return {
    rawPrompt: resolved.text,
    isInlinePrompt: resolved.source === "inline",
  };
};

/** The branches a run works with, derived from the host's current branch. */
interface RunBranches {
  /** The host's current branch: the TARGET_BRANCH built-in prompt argument. */
  readonly currentHostBranch: string;
  /** The branch the agent works on. */
  readonly resolvedBranch: string;
  /** Set when using a temp branch: prefixes the log filename. */
  readonly targetBranch: string | undefined;
  /** The branch passed to orchestrate (see `resolveRunBranches`). */
  readonly orchestrateBranch: string | undefined;
}

const resolveRunBranches = async (
  options: RunOptions,
  branchStrategy: BranchStrategy,
  hostRepoDir: string,
): Promise<RunBranches> => {
  // Explicit branch when in branch mode
  const branch =
    branchStrategy.type === "branch" ? branchStrategy.branch : undefined;
  const currentHostBranch = await runPromise(getCurrentBranch(hostRepoDir));
  return {
    currentHostBranch,
    // When in merge-to-head mode, generate a temporary branch name.
    // In head mode, use the host's current branch directly (no worktree).
    resolvedBranch:
      branchStrategy.type === "head"
        ? currentHostBranch
        : (branch ?? generateTempBranchName(options.name)),
    // When using a temp branch, prefix the log filename with the target branch
    // (the host's current branch) so developers can tell which branch was targeted.
    targetBranch:
      branchStrategy.type === "merge-to-head" ? currentHostBranch : undefined,
    // In head mode, pass the host branch so SandboxLifecycle skips the merge step.
    // In merge-to-head mode, branch is undefined (triggers merge). In branch mode, it's the explicit branch.
    orchestrateBranch:
      branchStrategy.type === "head" ? currentHostBranch : branch,
  };
};

/** Resolve env vars and merge with the agent and sandbox providers' env. */
const resolveRunEnv = async (options: RunOptions, hostRepoDir: string) =>
  mergeProviderEnv({
    resolvedEnv: await runPromise(
      resolveEnv(hostRepoDir).pipe(Effect.provide(NodeContext.layer)),
    ),
    agentProviderEnv: options.agent.env,
    sandboxProviderEnv: options.sandbox.env,
  });

/** Shared inputs for building a run's layers and effect. */
interface RunSetup {
  readonly options: RunOptions;
  readonly branchStrategy: BranchStrategy;
  readonly hostRepoDir: string;
  readonly maxIterations: number;
  readonly branches: RunBranches;
  readonly logging: LoggingOption;
  /** Resolved env vars merged with the agent and sandbox providers' env. */
  readonly env: Record<string, string>;
  readonly rawPrompt: string;
  readonly isInlinePrompt: boolean;
}

/** `options.logging`, else a file under .sandcastle/logs named for the branch. */
const resolveRunLogging = (
  options: RunOptions,
  hostRepoDir: string,
  { resolvedBranch, targetBranch }: RunBranches,
): LoggingOption =>
  options.logging ?? {
    type: "file",
    path: join(
      hostRepoDir,
      ".sandcastle",
      "logs",
      buildLogFilename(resolvedBranch, targetBranch, options.name),
    ),
  };

const buildDisplayLayer = ({
  options,
  hostRepoDir,
  branches,
  logging,
}: RunSetup) => {
  if (logging.type !== "file") {
    return ClackDisplay.layer;
  }
  printFileDisplayStartup({
    logPath: logging.path,
    agentName: options.name,
    branch: branches.resolvedBranch,
    hostRepoDir,
  });
  return Layer.provide(FileDisplay.layer(logging.path), NodeFileSystem.layer);
};

/** The display, sandbox factory and agent stream layers for a run. */
const buildRunLayer = (setup: RunSetup) => {
  const { options, hostRepoDir, branchStrategy, branches, env } = setup;
  const displayLayer = buildDisplayLayer(setup);
  const factoryLayer = Layer.provide(
    WorktreeDockerSandboxFactory.layer,
    Layer.mergeAll(
      Layer.succeed(SandboxConfig, {
        env,
        hostRepoDir,
        copyToWorktree: options.copyToWorktree,
        name: options.name,
        // Create the worktree on the temp branch already shown to the user,
        // rather than letting WorktreeManager generate a second name.
        tempBranch:
          branchStrategy.type === "merge-to-head"
            ? branches.resolvedBranch
            : undefined,
        sandboxProvider: options.sandbox,
        branchStrategy,
        hooks: options.hooks,
        signal: options.signal,
        timeouts: options.timeouts,
      }),
      NodeFileSystem.layer,
      displayLayer,
    ),
  );
  return Layer.mergeAll(
    factoryLayer,
    displayLayer,
    agentStreamEmitterLayer(buildAgentStreamHandler(setup.logging)),
  );
};

/** Shows the run summary, builds the prompt, and orchestrates the iterations. */
const runIterations = ({
  options,
  hostRepoDir,
  maxIterations,
  branches,
  rawPrompt,
  isInlinePrompt,
}: RunSetup) =>
  Effect.gen(function* () {
    const d = yield* Display;
    yield* d.intro(options.name ?? "sandcastle");
    const rows = buildRunSummaryRows({
      name: options.name,
      agentName: options.agent.name,
      sandboxName: options.sandbox.name,
      maxIterations,
      branch: branches.resolvedBranch,
    });
    yield* d.summary("Sandcastle Run", rows);

    const resolvedPrompt = yield* buildAgentPrompt({
      rawPrompt,
      isInlinePrompt,
      userArgs: options.promptArgs ?? {},
      sourceBranch: branches.resolvedBranch,
      targetBranch: branches.currentHostBranch,
    });

    const orchestrateResult = yield* orchestrate({
      hostRepoDir,
      iterations: maxIterations,
      hooks: options.hooks,
      prompt: resolvedPrompt,
      branch: branches.orchestrateBranch,
      provider: options.agent,
      completionSignal: options.completionSignal,
      idleTimeoutSeconds: options.idleTimeoutSeconds,
      completionTimeoutSeconds: options.completionTimeoutSeconds,
      name: options.name,
      resumeSession: options.resumeSession,
      forkSession: options.forkSession,
      signal: options.signal,
      skipPromptExpansion: isInlinePrompt,
      timeouts: options.timeouts,
    });

    yield* reportRunEnd(orchestrateResult);
    return orchestrateResult;
  });

/** Runs the iterations; with file logging, errors are written to the log first. */
const executeRun = async (setup: RunSetup): Promise<OrchestrateResult> => {
  const baseEffect = runIterations(setup);
  // In stdout mode (ClackDisplay), errors are already shown by withFriendlyErrors
  // in main.ts, so we skip to avoid duplicate terminal output.
  const withErrorLog =
    setup.logging.type === "file"
      ? baseEffect.pipe(
          Effect.tapError((error) =>
            Effect.gen(function* () {
              const d = yield* Display;
              yield* d.status(formatErrorMessage(error), "error");
            }),
          ),
        )
      : baseEffect;
  const runLayer = buildRunLayer(setup);
  try {
    return await runPromise(withErrorLog.pipe(Effect.provide(runLayer)));
  } catch (error: unknown) {
    // If the signal was aborted, surface its reason verbatim (no wrapping)
    setup.options.signal?.throwIfAborted();
    throw error;
  }
};

/**
 * Extracts structured output from a finished run. On a StructuredOutputError
 * with retries left and a session to resume, retries with a token-efficient
 * feedback prompt; each retry decrements maxRetries, so it terminates (#825).
 */
const withStructuredOutput = async (
  options: RunOptions & { output: NonNullable<RunOptions["output"]> },
  baseResult: RunResult,
  outputMaxRetries: number,
): Promise<RunResult & { output?: unknown }> => {
  // Structured output runs are single-iteration, so the last iteration is the
  // one that produced this stdout. Carry its session id onto the error so a
  // caller can resume the same session to re-emit corrected output.
  const lastIteration = baseResult.iterations.at(-1);
  try {
    const output = await extractStructuredOutput(
      baseResult.stdout,
      options.output,
      {
        commits: baseResult.commits,
        branch: baseResult.branch,
        preservedWorktreePath: baseResult.preservedWorktreePath,
        sessionId: lastIteration?.sessionId,
        sessionFilePath: lastIteration?.sessionFilePath,
      },
    );
    return { ...baseResult, output };
  } catch (error) {
    if (
      error instanceof StructuredOutputError &&
      outputMaxRetries > 0 &&
      error.sessionId !== undefined
    ) {
      const retriesRemainingAfter = outputMaxRetries - 1;
      const retryOutput = {
        ...options.output,
        maxRetries: retriesRemainingAfter,
      };
      return run({
        ...options,
        prompt: buildStructuredOutputRetryFeedback(
          error,
          retriesRemainingAfter,
        ),
        promptFile: undefined,
        promptArgs: undefined,
        resumeSession: error.sessionId,
        forkSession: false,
        output: retryOutput,
      } as RunOptions);
    }
    throw error;
  }
};

/** The run's result, with its follow-ups and any structured output. */
const finishRun = async ({
  options,
  result,
  logging,
  outputMaxRetries,
}: {
  readonly options: RunOptions;
  readonly result: OrchestrateResult;
  readonly logging: LoggingOption;
  readonly outputMaxRetries: number;
}): Promise<RunResult & { output?: unknown }> => {
  const baseResult = {
    ...result,
    logFilePath: logging.type === "file" ? logging.path : undefined,
    resume: followUpRun(options, result, "resume"),
    fork: followUpRun(options, result, "fork"),
  };
  // Extract structured output after the iteration completes (separate pass from completion signal)
  const { output } = options;
  if (!output) {
    return baseResult;
  }
  return withStructuredOutput(
    { ...options, output },
    baseResult,
    outputMaxRetries,
  );
};

/** Overload: with `Output.object`, returns `RunResult` with typed `output: T`. */
export function run<T, A extends AgentProvider>(
  options: RunOptions<A> & { output: OutputObjectDefinition<T> },
): Promise<RunResult & { output: T }>;
/** Overload: with `Output.string`, returns `RunResult` with `output: string`. */
export function run<A extends AgentProvider>(
  options: RunOptions<A> & { output: OutputStringDefinition },
): Promise<RunResult & { output: string }>;
/** Overload: without `output`, returns the standard `RunResult`. */
export function run<A extends AgentProvider>(
  options: RunOptions<A>,
): Promise<RunResult>;
export async function run(
  options: RunOptions,
): Promise<RunResult & { output?: unknown }> {
  // If signal is already aborted, reject immediately without any setup
  options.signal?.throwIfAborted();

  const { maxIterations = DEFAULT_MAX_ITERATIONS } = options;
  const branchStrategy = resolveBranchStrategy(options);

  // Validate: timeouts must be positive (0 would fire before the agent's first output)
  validateTimeoutOptions(options);
  validateBranchOptions(options, branchStrategy.type);
  const isResuming = validateSessionOptions(options, maxIterations);
  const outputMaxRetries = validateOutputOptions(options, maxIterations);

  const hostRepoDir = await resolveRunHostRepoDir(options, isResuming);

  const { rawPrompt, isInlinePrompt } = await resolveRunPrompt(options);
  const env = await resolveRunEnv(options, hostRepoDir);
  const branches = await resolveRunBranches(
    options,
    branchStrategy,
    hostRepoDir,
  );
  const logging = resolveRunLogging(options, hostRepoDir, branches);
  const result = await executeRun({
    options,
    branchStrategy,
    hostRepoDir,
    maxIterations,
    branches,
    logging,
    env,
    rawPrompt,
    isInlinePrompt,
  });

  return finishRun({ options, result, logging, outputMaxRetries });
}
