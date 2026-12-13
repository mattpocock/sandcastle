import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative } from "node:path";
import { tmpdir } from "node:os";
import {
  claudeHostSessionPath,
  claudeSandboxSessionPath,
  claudeSubagentsDirOnHost,
  copilotHostSessionsDir,
  copilotSessionPath,
  cursorChatDirName,
  cursorHostChatsDir,
  encodePiSessionDir,
  findClaudeSessionOnHost,
  findCodexSessionOnHost,
  findPiSessionOnHost,
  homeDir,
  listClaudeSubagentSessionsInSandbox,
  locateSandboxSessionFile,
  makeSessionFileStorage,
  opencodeHostDatabase,
  opencodeHostSessionsDir,
  pathExists,
  piSessionDirPath,
  requireHostSessionPath,
  sandboxDirsOf,
  transferClaudeSession,
  transferCodexSession,
  transferCopilotSession,
  transferPiSession,
  vibeHostSessionDir,
  vibeHostSessionsDir,
} from "./SessionStore.js";
import type { HostSessionLookup, SessionInterchange } from "./SessionStore.js";
import type { BindMountSandboxHandle } from "./SandboxProvider.js";
import type { ContextWindow } from "./ContextWindow.js";
import { ForkNotSupportedError } from "./errors.js";
import type { CodexConfig } from "./codexConfig.js";
import { assertNoOwnedCodexKeys, codexConfigOverrides } from "./codexConfig.js";
import type { ClaudeCodeConfig } from "./claudeCodeConfig.js";
import {
  assertNoOwnedClaudeCodeKeys,
  claudeCodeConfigArgs,
} from "./claudeCodeConfig.js";
import type { OpenCodeConfig } from "./openCodeConfig.js";
import {
  assertNoOwnedOpenCodeKeys,
  assertOneOpenCodeConfig,
  openCodeConfigEnv,
} from "./openCodeConfig.js";

export type ParsedStreamEvent =
  | { type: "text"; text: string }
  /**
   * The input side of ONE model call (cache included), emitted once per call.
   * The Orchestrator keeps the last one per iteration; see ContextWindow.
   */
  | { type: "context_window"; contextWindow: ContextWindow }
  | { type: "result"; result: string }
  | { type: "tool_call"; name: string; args: string }
  | { type: "session_id"; sessionId: string }
  /**
   * A session id that isn't a plain file name. Sandcastle won't name host
   * files after it, so a run that captures sessions fails on it.
   */
  | { type: "unusable_session_id"; sessionId: string }
  | { type: "usage"; usage: IterationUsage }
  /**
   * The agent reported a failure in its own stream (an API rejection, a
   * failed turn). Some agents exit 0 after one, so the Orchestrator fails the
   * run on it whatever the exit code.
   */
  | { type: "error"; message: string }
  /**
   * The agent stopped at a limit it was given (Claude Code's `--max-turns`
   * or `--max-budget-usd`). It exits non-zero, but the Orchestrator ends the
   * iteration as one that output no completion signal, and the run goes on.
   */
  | { type: "limit_stop"; reason: LimitStopReason; message: string }
  /**
   * The agent's own words on a failure that is not authoritative on its own
   * (Claude Code prints one for a turn that is interrupted and carries on).
   * Used only to explain a non-zero exit.
   */
  | { type: "failure_detail"; message: string };

const PLAIN_NAME = /^[A-Za-z0-9._-]+$/u;

/**
 * Sandcastle names host files after a session id, and the id comes from the
 * agent's own output, so only a plain file name is taken as one.
 */
const isPlainSessionId = (id: string): boolean =>
  PLAIN_NAME.test(id) && id !== "." && id !== "..";

/**
 * The events for a session id an agent reported (see ParsedStreamEvent). An
 * empty id names no file, and the Orchestrator captures nothing for it.
 */
const sessionIdEvent = (id: unknown): ParsedStreamEvent[] => {
  if (typeof id !== "string") return [];
  return id === "" || isPlainSessionId(id)
    ? [{ type: "session_id", sessionId: id }]
    : [{ type: "unusable_session_id", sessionId: id }];
};

/** A limit an agent stopped at, as reported in `IterationResult.stopReason`. */
export type LimitStopReason = "max-turns" | "max-budget";

/** Claude Code's `result` subtypes for a session stopped at a limit. */
const CLAUDE_LIMIT_SUBTYPES: Readonly<Record<string, LimitStopReason>> = {
  error_max_turns: "max-turns",
  error_max_budget_usd: "max-budget",
};

/** @internal Single-quote a string for safe use in a POSIX shell command. */
export const shellEscape = (s: string): string =>
  `'${s.replaceAll("'", String.raw`'\''`)}'`;

/**
 * Render a provider's `extraArgs` option as a shell fragment: each argument
 * single-quoted and preceded by a space, ready to append to a print command.
 * A function is called here, once per command built. `""` when there is
 * nothing to add.
 */
const renderExtraArgs = (
  extraArgs: readonly string[] | (() => readonly string[]) | undefined,
): string => {
  const args = typeof extraArgs === "function" ? extraArgs() : extraArgs;
  return (args ?? []).map((arg) => ` ${shellEscape(arg)}`).join("");
};

/**
 * Build a `context_window` event from ONE model call's input-side buckets
 * (uncached input plus each cache bucket the agent reports separately).
 * Returns nothing when the input is missing or the call reports zero tokens,
 * so a malformed or failed call cannot replace a real figure.
 */
const contextWindowEvent = (
  input: unknown,
  ...cacheBuckets: unknown[]
): ParsedStreamEvent[] => {
  if (typeof input !== "number") return [];
  let tokens = input;
  for (const n of cacheBuckets) if (typeof n === "number") tokens += n;
  return tokens > 0
    ? [{ type: "context_window", contextWindow: { tokens } }]
    : [];
};

/**
 * Claude Code: each `assistant` line carries its API call's `message.usage`
 * (lines split from one call repeat it), so the last one is the last call.
 * Subagent lines (`parent_tool_use_id` set) belong to another context and are
 * skipped. The `result` line's usage is summed over every call of the turn
 * and is deliberately never used.
 */
const parseClaudeContextWindow = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  try {
    const obj = JSON.parse(line);
    if (obj.type !== "assistant" || obj.parent_tool_use_id) return [];
    const u = obj.message?.usage;
    return contextWindowEvent(
      u?.input_tokens,
      u?.cache_creation_input_tokens,
      u?.cache_read_input_tokens,
    );
  } catch {
    return [];
  }
};

/** Maps allowlisted tool names to the input field containing the display arg */
const TOOL_ARG_FIELDS: Record<string, string> = {
  Bash: "command",
  WebSearch: "query",
  WebFetch: "url",
  Agent: "description",
  Skill: "skill",
};

/** `value.message` when `value` is an object whose `message` is a string. */
const messageField = (value: unknown): string | undefined =>
  typeof value === "object" &&
  value !== null &&
  "message" in value &&
  typeof value.message === "string"
    ? value.message
    : undefined;

/**
 * Extract an error message from a parsed JSON error event.
 * Handles { error: "string" }, { error: { message: "string" } },
 * { error: { data: { message: "string" } } }, and { message: "string" }.
 */
const extractErrorMessage = (obj: unknown): string | undefined => {
  if (typeof obj !== "object" || obj === null) {
    return undefined;
  }
  const err = "error" in obj ? obj.error : undefined;
  if (typeof err === "string") {
    return err;
  }
  if (typeof err === "object" && err !== null) {
    const nested =
      messageField(err) ?? ("data" in err ? messageField(err.data) : undefined);
    if (nested !== undefined) {
      return nested;
    }
  }
  return messageField(obj);
};

/** A content block of a Claude `assistant` stream-json event. */
interface ClaudeContentBlock {
  type: string;
  text?: string;
  name?: string;
  input?: Record<string, unknown>;
}

/** The tool_call event for an allowlisted tool_use block, if it is one. */
const toolCallFromClaudeBlock = (
  block: ClaudeContentBlock,
): ParsedStreamEvent | undefined => {
  if (
    block.type !== "tool_use" ||
    typeof block.name !== "string" ||
    block.input === undefined
  ) {
    return undefined;
  }
  const argField = TOOL_ARG_FIELDS[block.name];
  if (argField === undefined) {
    return undefined; // not allowlisted
  }
  const argValue = block.input[argField];
  if (typeof argValue !== "string") {
    return undefined; // missing/wrong arg field
  }
  return { type: "tool_call", name: block.name, args: argValue };
};

/** Joins each run of consecutive text events into one text event. */
const mergeAdjacentText = (
  events: readonly ParsedStreamEvent[],
): ParsedStreamEvent[] => {
  const merged: ParsedStreamEvent[] = [];
  for (const event of events) {
    const last = merged.at(-1);
    if (event.type === "text" && last?.type === "text") {
      merged[merged.length - 1] = {
        type: "text",
        text: last.text + event.text,
      };
    } else {
      merged.push(event);
    }
  }
  return merged;
};

/**
 * Turns a Claude assistant message's content blocks into events, in order:
 * consecutive text blocks are joined into one text event, and allowlisted
 * tool_use blocks become tool_call events. Other blocks are dropped.
 */
const parseClaudeAssistantContent = (
  content: readonly ClaudeContentBlock[],
): ParsedStreamEvent[] =>
  mergeAdjacentText(
    content.flatMap((block): ParsedStreamEvent[] => {
      if (block.type === "text" && typeof block.text === "string") {
        return [{ type: "text", text: block.text }];
      }
      const toolCall = toolCallFromClaudeBlock(block);
      return toolCall === undefined ? [] : [toolCall];
    }),
  );

/**
 * Claude Code's final `result` line. A session stopped at `--max-turns` or
 * `--max-budget-usd` has `result: null`, its limit in `subtype` and the
 * reason in `errors[]`. Other lines with `result: null` (an interrupted turn
 * prints `error_during_execution` and carries on) give their `errors[]` as
 * detail for a non-zero exit, not as a failure.
 */
const parseClaudeResult = (obj: unknown): ParsedStreamEvent[] => {
  if (typeof obj !== "object" || obj === null) return [];
  const subtype: unknown = Reflect.get(obj, "subtype");
  const result: unknown = Reflect.get(obj, "result");
  const isError = Reflect.get(obj, "is_error") === true;
  const errorList: unknown = Reflect.get(obj, "errors");
  const errors = Array.isArray(errorList)
    ? errorList.filter((e): e is string => typeof e === "string").join("\n")
    : "";
  const limit =
    typeof subtype === "string" && Object.hasOwn(CLAUDE_LIMIT_SUBTYPES, subtype)
      ? CLAUDE_LIMIT_SUBTYPES[subtype]
      : undefined;
  if (limit !== undefined) {
    return [{ type: "limit_stop", reason: limit, message: errors }];
  }
  if (typeof result === "string") {
    if (isError) {
      return [{ type: "error", message: result }];
    }
    return [{ type: "result", result }];
  }
  if (isError && errors !== "") {
    return [{ type: "failure_detail", message: errors }];
  }
  return [];
};

const parseStreamJsonLine = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  try {
    const obj = JSON.parse(line);
    if (obj.type === "assistant" && Array.isArray(obj.message?.content)) {
      return parseClaudeAssistantContent(
        obj.message.content as ClaudeContentBlock[],
      );
    }
    if (obj.type === "result") {
      return parseClaudeResult(obj);
    }
    if (
      obj.type === "system" &&
      obj.subtype === "init" &&
      typeof obj.session_id === "string"
    ) {
      return sessionIdEvent(obj.session_id);
    }
  } catch {
    // Not valid JSON — skip
  }
  return [];
};

/** Reads `<kind>ToolCall.args[field]` when it is a string. */
const cursorToolCallArg = (
  toolCall: unknown,
  field: string,
): string | undefined => {
  if (typeof toolCall !== "object" || toolCall === null) {
    return undefined;
  }
  const args: unknown = Reflect.get(toolCall, "args");
  if (typeof args !== "object" || args === null) {
    return undefined;
  }
  const value: unknown = Reflect.get(args, field);
  return typeof value === "string" ? value : undefined;
};

/**
 * Cursor's typed tool calls: `<kind>ToolCall` → display name and the arg it
 * shows. Newer Cursor CLIs (verified 2026-10-31, composer-2) run shell
 * commands as `shellToolCall` and write files as `editToolCall`.
 */
const CURSOR_TYPED_TOOL_CALLS: readonly {
  readonly kind: string;
  readonly name: string;
  readonly field: string;
}[] = [
  { kind: "readToolCall", name: "Read", field: "path" },
  { kind: "writeToolCall", name: "Write", field: "path" },
  { kind: "editToolCall", name: "Edit", field: "path" },
  { kind: "shellToolCall", name: "Bash", field: "command" },
];

/** Cursor's older `function` tool call: `{ name, arguments: "<json>" }`. */
const parseCursorFunctionToolCall = (fn: unknown): ParsedStreamEvent[] => {
  if (typeof fn !== "object" || fn === null) {
    return [];
  }
  const name: unknown = Reflect.get(fn, "name");
  if (typeof name !== "string") {
    return [];
  }
  const rawArguments: unknown = Reflect.get(fn, "arguments");
  const rawArgs = typeof rawArguments === "string" ? rawArguments : "";
  if (rawArgs === "") {
    return [{ type: "tool_call", name, args: "" }];
  }
  try {
    const parsedArgs = JSON.parse(rawArgs) as unknown;
    const command: unknown =
      typeof parsedArgs === "object" && parsedArgs !== null
        ? Reflect.get(parsedArgs, "command")
        : undefined;
    if (typeof command === "string") {
      return [{ type: "tool_call", name: "Bash", args: command }];
    }
  } catch {
    // Use raw arguments string for display.
  }
  return [{ type: "tool_call", name, args: rawArgs }];
};

/** Cursor stream-json emits top-level `tool_call` events (see Cursor CLI output-format docs). */
const parseCursorToolCallStarted = (
  obj: Record<string, unknown>,
): ParsedStreamEvent[] => {
  if (obj.type !== "tool_call" || obj.subtype !== "started") {
    return [];
  }
  const toolCall = obj.tool_call;
  if (typeof toolCall !== "object" || toolCall === null) {
    return [];
  }
  for (const { kind, name, field } of CURSOR_TYPED_TOOL_CALLS) {
    const args = cursorToolCallArg(Reflect.get(toolCall, kind), field);
    if (args !== undefined) {
      return [{ type: "tool_call", name, args }];
    }
  }
  return parseCursorFunctionToolCall(Reflect.get(toolCall, "function"));
};

/**
 * Cursor emits no `context_window` events on purpose. Its only token figures
 * are on the `result` line, summed over every model call of the turn (verified
 * 2026-10-31: `cacheReadTokens` grew ~5.5x with five calls over the same
 * content). With no per-call figure, no line beats a wrong one.
 */
const parseCursorStreamLine = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line) as Record<string, unknown>;
  } catch {
    // Not valid JSON — skip
    return [];
  }
  if (obj.type === "tool_call") {
    return parseCursorToolCallStarted(obj);
  }
  return parseStreamJsonLine(line);
};

/**
 * What Sandcastle passes to an agent provider's `buildPrintCommand()` for one iteration.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#agentcommandoptions}
 */
export interface AgentCommandOptions {
  readonly prompt: string;
  readonly dangerouslySkipPermissions: boolean;
  /** When set, the agent should resume the given session ID instead of starting fresh. */
  readonly resumeSession?: string;
  /** When true alongside `resumeSession`, the agent forks the session instead of continuing it. */
  readonly forkSession?: boolean;
}

/**
 * The shell command that runs the agent for one iteration, and the text piped to its stdin.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#printcommand}
 */
export interface PrintCommand {
  readonly command: string;
  readonly stdin?: string;
}

/**
 * The token usage of an iteration's last model call, read from its agent session.
 *
 * @see {@link https://www.aihero.dev/sandcastle/run#iterationusage}
 */
export interface IterationUsage {
  readonly inputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly outputTokens: number;
}

export interface AgentSessionStorage {
  /** Transfer a session JSONL from the sandbox into the host store. */
  captureToHost(args: {
    hostCwd: string;
    sandboxCwd: string;
    sessionId: string;
    handle: BindMountSandboxHandle;
  }): Promise<void>;
  /** Transfer a session JSONL from the host store into the sandbox. */
  resumeIntoSandbox(args: {
    hostCwd: string;
    sandboxCwd: string;
    sessionId: string;
    handle: BindMountSandboxHandle;
  }): Promise<void>;
  /** Read a captured session JSONL from the host store. Returns undefined when absent. */
  readHostSession(cwd: string, sessionId: string): Promise<string | undefined>;
  /** Whether a session with the given id exists in the host store keyed on cwd. */
  existsOnHost(cwd: string, sessionId: string): Promise<boolean>;
  /** Absolute host path where a session would be stored (for not-found error messages). */
  hostSessionFilePath(cwd: string, sessionId: string): string | undefined;
  /**
   * Locate a session on the host by its unique id, independent of cwd encoding.
   * Used by the no-sandbox resume precheck, where the agent runs on the host and
   * writes the session in place under a cwd-derived directory Sandcastle cannot
   * reliably reconstruct. Returns the located path (or `undefined`) plus the
   * directory that was searched (for not-found errors).
   */
  findByIdOnHost(sessionId: string): Promise<HostSessionLookup>;
  /**
   * `false` when the agent's CLI can resume a session but has no native fork:
   * `.fork()` then throws `ForkNotSupportedError` before any sandbox starts.
   * Omitted means the agent forks.
   */
  readonly canFork?: boolean;
}

/**
 * What every agent provider factory returns, for the `agent` option of `run()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#agentprovider}
 */
export interface AgentProvider {
  readonly name: string;
  /** Environment variables injected by this agent provider. */
  readonly env: Record<string, string>;
  /** When true, session capture is enabled for this provider. */
  readonly captureSessions: boolean;
  /** Provider-owned storage and transfer behavior for resumable agent sessions. */
  readonly sessionStorage?: AgentSessionStorage;
  buildPrintCommand(options: AgentCommandOptions): PrintCommand;
  buildInteractiveArgs?(options: AgentCommandOptions): string[];
  parseStreamLine(line: string): ParsedStreamEvent[];
  /** Parse token usage from the captured session JSONL content. Only implemented by Claude Code. */
  parseSessionUsage?(content: string): IterationUsage | undefined;
  /** Parse the last model call's context window from the captured session JSONL. */
  parseSessionContextWindow?(content: string): ContextWindow | undefined;
}

export const DEFAULT_MODEL = "opus";

// ---------------------------------------------------------------------------
// Session storage helpers — file I/O lives here so callers (Orchestrator,
// resumePrecheck) work against the high-level AgentSessionStorage interface
// and tests can exercise transferClaudeSession / transferCodexSession as
// pure string functions.
// ---------------------------------------------------------------------------

const readSandboxFile = async (
  handle: Pick<BindMountSandboxHandle, "copyFileOut">,
  sandboxPath: string,
  tag: string,
): Promise<string> => {
  const tmpPath = join(
    tmpdir(),
    `sandcastle-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`,
  );
  await handle.copyFileOut(sandboxPath, tmpPath);
  try {
    return await readFile(tmpPath, "utf8");
  } finally {
    await rm(tmpPath, { force: true }).catch(() => {});
  }
};

/** A file to write into the sandbox; `tag` names its host temp file. */
interface SandboxFileWrite {
  readonly sandboxPath: string;
  readonly content: string;
  readonly tag: string;
}

const writeSandboxFile = async (
  handle: Pick<BindMountSandboxHandle, "copyFileIn" | "exec">,
  { sandboxPath, content, tag }: SandboxFileWrite,
): Promise<void> => {
  const tmpPath = join(
    tmpdir(),
    `sandcastle-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`,
  );
  await writeFile(tmpPath, content);
  try {
    await handle.exec(`mkdir -p ${JSON.stringify(posix.dirname(sandboxPath))}`);
    await handle.copyFileIn(tmpPath, sandboxPath);
  } finally {
    await rm(tmpPath, { force: true }).catch(() => {});
  }
};

/**
 * Read a Claude JSONL out of the sandbox, rewrite its `cwd` fields from
 * `fromCwd` → `toCwd`, and write the result to `destPath` on the host. Used
 * by `captureToHost` for both the main session file and each subagent /
 * workflow transcript — the read→rewrite→ensure-dir→write sequence is
 * identical, only the source/dest paths differ.
 */
const copyClaudeSessionFile = async ({
  handle,
  sourcePath,
  fromCwd,
  toCwd,
  destPath,
  tag,
}: {
  handle: Pick<BindMountSandboxHandle, "copyFileOut">;
  sourcePath: string;
  fromCwd: string;
  toCwd: string;
  destPath: string;
  tag: string;
}): Promise<void> => {
  const jsonl = await readSandboxFile(handle, sourcePath, tag);
  const rewritten = transferClaudeSession(jsonl, fromCwd, toCwd);
  await mkdir(dirname(destPath), { recursive: true });
  await writeFile(destPath, rewritten);
};

/** A Claude session to copy out of the sandbox, and where it goes. */
interface ClaudeSessionCapture {
  handle: BindMountSandboxHandle;
  hostCwd: string;
  sandboxCwd: string;
  sessionId: string;
  sandboxProjectsDir: string;
  hostProjectsDir: string | undefined;
}

/**
 * Subagent / workflow transcripts: best-effort. A missing `subagents/`
 * dir is the normal case (no Agent-tool / Workflow usage this run);
 * an individual subagent failing to copy must not abort siblings or
 * the (already-successful) main capture.
 */
const captureClaudeSubagents = async ({
  handle,
  hostCwd,
  sandboxCwd,
  sessionId,
  sandboxProjectsDir,
  hostProjectsDir,
}: ClaudeSessionCapture): Promise<void> => {
  const subagentSandboxPaths = await listClaudeSubagentSessionsInSandbox(
    sandboxCwd,
    sessionId,
    handle,
    sandboxProjectsDir,
  );
  const hostSubagentsDir = claudeSubagentsDirOnHost(
    hostCwd,
    sessionId,
    hostProjectsDir,
  );
  for (const sandboxSubagentPath of subagentSandboxPaths) {
    try {
      await copyClaudeSessionFile({
        handle,
        sourcePath: sandboxSubagentPath,
        fromCwd: sandboxCwd,
        toCwd: hostCwd,
        destPath: join(hostSubagentsDir, posix.basename(sandboxSubagentPath)),
        tag: "claude-sub",
      });
    } catch (error) {
      console.error(
        `sandcastle: failed to capture Claude subagent transcript ${sandboxSubagentPath}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
};

/** What `resumeIntoSandbox` is given. */
type SessionTransfer = Parameters<AgentSessionStorage["resumeIntoSandbox"]>[0];

/** Where an agent keeps its sessions, on the host and in the sandbox. */
interface SessionDirs {
  readonly hostSessionsDir: string | undefined;
  readonly sandboxSessionsDir: string;
}

const resumeClaudeIntoSandbox = async (
  { hostCwd, sandboxCwd, sessionId, handle }: SessionTransfer,
  dirs: {
    readonly hostProjectsDir: string | undefined;
    readonly sandboxProjectsDir: string;
  },
): Promise<void> => {
  const hostPath = claudeHostSessionPath(
    hostCwd,
    sessionId,
    dirs.hostProjectsDir,
  );
  const jsonl = await readFile(hostPath, "utf8");
  await writeSandboxFile(handle, {
    sandboxPath: claudeSandboxSessionPath(
      sandboxCwd,
      sessionId,
      dirs.sandboxProjectsDir,
    ),
    content: transferClaudeSession(jsonl, hostCwd, sandboxCwd),
    tag: "claude-res",
  });
};

/**
 * Copies a Claude session out of the sandbox: the main session file, then
 * its subagent / workflow transcripts.
 */
const captureClaudeSession = (capture: ClaudeSessionCapture): Promise<void> =>
  // Main session: failure is fatal — the user expects their session.
  copyClaudeSessionFile({
    handle: capture.handle,
    sourcePath: claudeSandboxSessionPath(
      capture.sandboxCwd,
      capture.sessionId,
      capture.sandboxProjectsDir,
    ),
    fromCwd: capture.sandboxCwd,
    toCwd: capture.hostCwd,
    destPath: claudeHostSessionPath(
      capture.hostCwd,
      capture.sessionId,
      capture.hostProjectsDir,
    ),
    tag: "claude-cap",
  }).then(() => captureClaudeSubagents(capture));

const makeClaudeSessionStorage = (
  options?: ClaudeCodeOptions,
): AgentSessionStorage => {
  const hostProjectsDir = options?.sessionStorage?.hostProjectsDir;
  const sandboxProjectsDirOf = (handle: BindMountSandboxHandle): string =>
    options?.sessionStorage?.sandboxProjectsDir ??
    posix.join(sandboxDirsOf(handle).home, ".claude", "projects");

  return {
    hostSessionFilePath: (cwd, id) =>
      claudeHostSessionPath(cwd, id, hostProjectsDir),
    existsOnHost: (cwd, id) =>
      pathExists(claudeHostSessionPath(cwd, id, hostProjectsDir)),
    readHostSession: async (cwd, id) => {
      const path = claudeHostSessionPath(cwd, id, hostProjectsDir);
      if (!(await pathExists(path))) return undefined;
      return readFile(path, "utf8");
    },
    captureToHost: ({ hostCwd, sandboxCwd, sessionId, handle }) =>
      captureClaudeSession({
        handle,
        hostCwd,
        sandboxCwd,
        sessionId,
        sandboxProjectsDir: sandboxProjectsDirOf(handle),
        hostProjectsDir,
      }),
    resumeIntoSandbox: (transfer) =>
      resumeClaudeIntoSandbox(transfer, {
        hostProjectsDir,
        sandboxProjectsDir: sandboxProjectsDirOf(transfer.handle),
      }),
    findByIdOnHost: (id) => findClaudeSessionOnHost(id, hostProjectsDir),
  };
};

const resumeCodexIntoSandbox = async (
  { hostCwd, sandboxCwd, sessionId, handle }: SessionTransfer,
  dirs: SessionDirs,
): Promise<void> => {
  const found = await findCodexSessionOnHost(sessionId, dirs.hostSessionsDir);
  const path = requireHostSessionPath(found, sessionId);
  const jsonl = await readFile(path, "utf8");
  await writeSandboxFile(handle, {
    sandboxPath: posix.join(
      dirs.sandboxSessionsDir,
      ...relative(found.searchedRoot, path).split(/[\\/]/u),
    ),
    content: transferCodexSession(jsonl, hostCwd, sandboxCwd),
    tag: "codex-res",
  });
};

/**
 * Codex sessions live at YYYY/MM/DD/rollout-*-<id>.jsonl — the path is not
 * derivable from (cwd, id) alone, so we cache the path written by
 * captureToHost for hostSessionFilePath to surface on the IterationResult.
 */
const makeCodexSessionStorage = (
  options?: CodexOptions,
): AgentSessionStorage => {
  const hostSessionsDir = options?.sessionStorage?.hostSessionsDir;
  const sandboxSessionsDirOf = (handle: BindMountSandboxHandle): string =>
    options?.sessionStorage?.sandboxSessionsDir ??
    posix.join(sandboxDirsOf(handle).home, ".codex", "sessions");
  const capturedPaths = new Map<string, string>();

  return {
    hostSessionFilePath: (_cwd, id) => capturedPaths.get(id),
    existsOnHost: async (_cwd, id) => {
      const found = await findCodexSessionOnHost(id, hostSessionsDir);
      return found.path !== undefined;
    },
    readHostSession: async (_cwd, id) => {
      const found = await findCodexSessionOnHost(id, hostSessionsDir);
      if (!found.path) return undefined;
      return readFile(found.path, "utf8");
    },
    captureToHost: async ({ hostCwd, sandboxCwd, sessionId, handle }) => {
      const located = await locateSandboxSessionFile(
        handle,
        sandboxSessionsDirOf(handle),
        `rollout-*-${sessionId}.jsonl`,
      );
      const jsonl = await readSandboxFile(handle, located.path, "codex-cap");
      const rewritten = transferCodexSession(jsonl, sandboxCwd, hostCwd);
      const root = hostSessionsDir ?? join(homeDir(), ".codex", "sessions");
      const target = join(root, located.relativePath);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, rewritten);
      capturedPaths.set(sessionId, target);
    },
    resumeIntoSandbox: (transfer) =>
      resumeCodexIntoSandbox(transfer, {
        hostSessionsDir,
        sandboxSessionsDir: sandboxSessionsDirOf(transfer.handle),
      }),
    findByIdOnHost: (id) => findCodexSessionOnHost(id, hostSessionsDir),
  };
};

// ---------------------------------------------------------------------------
// Pi agent provider
// ---------------------------------------------------------------------------

/**
 * Where a captured pi session lands on the host. Pi resolves `--session <id>`
 * against the *current project's* encoded directory first; a transferred file
 * in any other directory hits the "fork session?" prompt, which hangs in
 * print/json mode. So we land the file in `--<enc-host-cwd>--/<filename>`, not
 * the sandbox's encoded dir.
 */
const piHostCaptureTarget = (
  hostCwd: string,
  sandboxPath: string,
  hostSessionsDir: string | undefined,
): string =>
  join(piSessionDirPath(hostCwd, hostSessionsDir), posix.basename(sandboxPath));

const resumePiIntoSandbox = async (
  { hostCwd, sandboxCwd, sessionId, handle }: SessionTransfer,
  dirs: SessionDirs,
): Promise<void> => {
  const found = await findPiSessionOnHost(sessionId, dirs.hostSessionsDir);
  const path = requireHostSessionPath(found, sessionId);
  const jsonl = await readFile(path, "utf8");
  const filename = posix.basename(path.replaceAll("\\", "/"));
  await writeSandboxFile(handle, {
    sandboxPath: posix.join(
      dirs.sandboxSessionsDir,
      encodePiSessionDir(sandboxCwd),
      filename,
    ),
    content: transferPiSession(jsonl, hostCwd, sandboxCwd),
    tag: "pi-res",
  });
};

// Pi names its JSONL `<timestamp>_<id>.jsonl`, so the file is not derivable
// from (cwd, id). captureToHost remembers what it wrote, so the iteration's
// sessionFilePath is the JSONL itself. Before capture (the resume precheck's
// not-found message) the best we can name is the directory.
const makePiSessionStorage = (options?: PiOptions): AgentSessionStorage => {
  const hostSessionsDir = options?.sessionStorage?.hostSessionsDir;
  const sandboxSessionsDirOf = (handle: BindMountSandboxHandle): string =>
    options?.sessionStorage?.sandboxSessionsDir ??
    posix.join(sandboxDirsOf(handle).home, ".pi", "agent", "sessions");
  const capturedPaths = new Map<string, string>();
  return {
    hostSessionFilePath: (cwd, id) =>
      capturedPaths.get(id) ?? piSessionDirPath(cwd, hostSessionsDir),
    existsOnHost: async (_cwd, id) => {
      const found = await findPiSessionOnHost(id, hostSessionsDir);
      return found.path !== undefined;
    },
    readHostSession: async (_cwd, id) => {
      const { path } = await findPiSessionOnHost(id, hostSessionsDir);
      return path === undefined ? undefined : readFile(path, "utf8");
    },
    captureToHost: async ({ hostCwd, sandboxCwd, sessionId, handle }) => {
      const located = await locateSandboxSessionFile(
        handle,
        sandboxSessionsDirOf(handle),
        `*_${sessionId}.jsonl`,
      );
      const jsonl = await readSandboxFile(handle, located.path, "pi-cap");
      const rewritten = transferPiSession(jsonl, sandboxCwd, hostCwd);
      const target = piHostCaptureTarget(
        hostCwd,
        located.path,
        hostSessionsDir,
      );
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, rewritten);
      capturedPaths.set(sessionId, target);
    },
    resumeIntoSandbox: (transfer) =>
      resumePiIntoSandbox(transfer, {
        hostSessionsDir,
        sandboxSessionsDir: sandboxSessionsDirOf(transfer.handle),
      }),
    findByIdOnHost: (id) => findPiSessionOnHost(id, hostSessionsDir),
  };
};

/** A message in pi's `agent_end` event. */
interface PiAgentEndMessage {
  role: string;
  content: { type: string; text?: string }[];
  stopReason?: string;
  errorMessage?: string;
}

/** The last assistant message, or null if there is none. */
const lastAssistantMessage = (
  messages: readonly (PiAgentEndMessage | null)[],
): PiAgentEndMessage | null => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role === "assistant") {
      return msg;
    }
  }
  return null;
};

/**
 * Reads pi's final answer from its `agent_end` messages: the last assistant
 * message's text as a result, or an error if that message stopped on error.
 */
const parsePiAgentEnd = (
  messages: readonly (PiAgentEndMessage | null)[],
): ParsedStreamEvent[] => {
  const msg = lastAssistantMessage(messages);
  if (msg === null) {
    return [];
  }
  // When the model call fails (e.g. an API 400), pi puts the error on
  // the last assistant message and still exits 0.
  if (msg.stopReason === "error") {
    return [
      {
        type: "error",
        message:
          typeof msg.errorMessage === "string" && msg.errorMessage
            ? msg.errorMessage
            : 'pi stopped with stopReason "error"',
      },
    ];
  }
  const texts = msg.content.flatMap((block) =>
    block.type === "text" && typeof block.text === "string" ? [block.text] : [],
  );
  return texts.length > 0 ? [{ type: "result", result: texts.join("") }] : [];
};

/**
 * Map one pi message's `usage` (`input`, `output`, `cacheRead` and
 * `cacheWrite` are separate buckets) to IterationUsage.
 */
const parsePiUsage = (u: unknown): IterationUsage | undefined => {
  if (typeof u !== "object" || u === null) {
    return undefined;
  }
  const field = (key: string): unknown => Reflect.get(u, key);
  const input = field("input");
  const output = field("output");
  const cacheRead = field("cacheRead");
  const cacheWrite = field("cacheWrite");
  if (
    typeof input !== "number" ||
    typeof output !== "number" ||
    typeof cacheRead !== "number" ||
    typeof cacheWrite !== "number"
  ) {
    return undefined;
  }
  return {
    inputTokens: input,
    cacheCreationInputTokens: cacheWrite,
    cacheReadInputTokens: cacheRead,
    outputTokens: output,
  };
};

const parsePiStreamLine = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  try {
    const obj = JSON.parse(line);
    // The first line of pi's --mode json stdout stream is a `session` header
    // carrying the UUID; subsequent stream entries (model_change,
    // thinking_level_change, message, ...) do not. Verified against
    // @mariozechner/pi-coding-agent 0.73.1 and @earendil-works/pi-coding-agent 1.5.0.
    if (obj.type === "session" && typeof obj.id === "string") {
      return sessionIdEvent(obj.id);
    }
    // Each assistant message_end is one model call with its own usage. Not
    // agent_end, whose messages[] repeat every call's usage. The Orchestrator
    // keeps the last event of each kind, so both report the last call.
    if (obj.type === "message_end" && obj.message?.role === "assistant") {
      const u = obj.message.usage;
      const usage = parsePiUsage(u);
      return [
        ...contextWindowEvent(u?.input, u?.cacheRead, u?.cacheWrite),
        ...(usage ? [{ type: "usage" as const, usage }] : []),
      ];
    }
    if (obj.type === "message_update" && obj.assistantMessageEvent) {
      const evt = obj.assistantMessageEvent as {
        type: string;
        delta?: string;
      };
      if (evt.type === "text_delta" && typeof evt.delta === "string") {
        return [{ type: "text", text: evt.delta }];
      }
      return [];
    }
    if (obj.type === "tool_execution_start") {
      const rawName = obj.toolName;
      if (typeof rawName !== "string") return [];
      // Pi's built-in tools are lowercase (`bash`); match the shared allowlist
      // case-insensitively and display its canonical name (`Bash`).
      const toolName = Object.keys(TOOL_ARG_FIELDS).find(
        (name) => name.toLowerCase() === rawName.toLowerCase(),
      );
      if (toolName === undefined) return [];
      const argField = TOOL_ARG_FIELDS[toolName];
      if (argField === undefined) return [];
      const args = obj.args as Record<string, unknown> | undefined;
      if (!args) return [];
      const argValue = args[argField];
      if (typeof argValue !== "string") return [];
      return [{ type: "tool_call", name: toolName, args: argValue }];
    }
    // Pi emits agent_error / error events on stdout (not stderr) for auth
    // failures, rate limits, and API errors.
    if (obj.type === "agent_error" || obj.type === "error") {
      const msg = extractErrorMessage(obj);
      return msg ? [{ type: "error", message: msg }] : [];
    }
    if (obj.type === "agent_end" && Array.isArray(obj.messages)) {
      return parsePiAgentEnd(obj.messages as (PiAgentEndMessage | null)[]);
    }
  } catch {
    // Not valid JSON — skip
  }
  return [];
};

/**
 * Options for `pi()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#pioptions}
 */
export interface PiOptions {
  /** Reasoning effort level, passed as Pi's `--thinking` flag. */
  readonly thinking?:
    | "off"
    | "minimal"
    | "low"
    | "medium"
    | "high"
    | "xhigh"
    | "max";
  /** More arguments for the print command, for flags Sandcastle has no option for. */
  readonly extraArgs?: readonly string[] | (() => readonly string[]);
  /** Environment variables injected by this agent provider. */
  readonly env?: Record<string, string>;
  /** When false, session capture is disabled. Default: true. */
  readonly captureSessions?: boolean;
  /** Override pi session directories for tests or non-standard installs. */
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxSessionsDir?: string;
  };
}

/**
 * The agent provider for Pi, running the given model.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#pi}
 */
export const pi = (
  model: string,
  options?: PiOptions,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => ({
  name: "pi",
  env: options?.env ?? {},
  captureSessions: options?.captureSessions ?? true,
  sessionStorage: makePiSessionStorage(options),

  buildPrintCommand({
    prompt,
    resumeSession,
    forkSession,
  }: AgentCommandOptions): PrintCommand {
    const thinkingFlag = options?.thinking
      ? ` --thinking ${options.thinking}`
      : "";
    // Pi persists print-mode sessions by default; `--session <id>` resolves an
    // existing session and appends to it in place. Drop the legacy
    // `--no-session` flag so fresh runs also persist and can be resumed later.
    // `--fork <id>` instead copies the session into a new file under a fresh
    // id (reported on the stream's `session` header line), leaving the parent
    // untouched. Pi rejects `--fork` combined with `--session`.
    const sessionFlag = resumeSession
      ? ` --${forkSession ? "fork" : "session"} ${shellEscape(resumeSession)}`
      : "";
    return {
      command: `pi -p --mode json --model ${shellEscape(model)}${thinkingFlag}${sessionFlag}${renderExtraArgs(options?.extraArgs)}`,
      stdin: prompt,
    };
  },

  buildInteractiveArgs({ prompt }: AgentCommandOptions): string[] {
    const args = ["pi", "--model", model];
    if (prompt) args.push(prompt);
    return args;
  },

  parseStreamLine(line: string): ParsedStreamEvent[] {
    return parsePiStreamLine(line);
  },
});

// ---------------------------------------------------------------------------
// Codex agent provider
// ---------------------------------------------------------------------------

/**
 * Map a Codex `turn.completed` usage object to the Claude-shaped IterationUsage.
 *
 * OpenAI/Codex usage is `{ input_tokens, cached_input_tokens, output_tokens }`,
 * where `input_tokens` is the *total* prompt tokens and `cached_input_tokens` is
 * a subset already included in that total. There is no cache-creation concept.
 * To avoid double-counting cached tokens in the context-window display (which
 * sums input + cacheCreation + cacheRead), the cached portion maps to
 * `cacheReadInputTokens` and the remainder to `inputTokens`.
 */
const parseCodexUsage = (usage: unknown): IterationUsage | undefined => {
  if (typeof usage !== "object" || usage === null) return undefined;
  const u = usage as Record<string, unknown>;
  if (
    typeof u.input_tokens !== "number" ||
    typeof u.cached_input_tokens !== "number" ||
    typeof u.output_tokens !== "number"
  ) {
    return undefined;
  }
  return {
    inputTokens: u.input_tokens - u.cached_input_tokens,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: u.cached_input_tokens,
    outputTokens: u.output_tokens,
  };
};

/**
 * Codex's `exec --json` stream has no per-request usage: `turn.completed`
 * sums every request of the session (#898). The rollout JSONL does: each
 * `token_count` event has `last_token_usage` (one request; its `input_tokens`
 * already includes cached and cache-write tokens) and the model's
 * `model_context_window`. The last one is the last request.
 */
const parseCodexSessionContextWindow = (
  content: string,
): ContextWindow | undefined => {
  const lines = content.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.startsWith("{")) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.type !== "event_msg" || obj.payload?.type !== "token_count") {
        continue;
      }
      const { info } = obj.payload;
      const tokens = info?.last_token_usage?.input_tokens;
      if (typeof tokens !== "number" || tokens <= 0) continue;
      const limit = info.model_context_window;
      return typeof limit === "number" && limit > 0
        ? { tokens, limit }
        : { tokens };
    } catch {
      // Not valid JSON — skip
    }
  }
  return undefined;
};

const parseCodexStreamLine = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  try {
    const obj = JSON.parse(line);

    if (obj.type === "thread.started" && typeof obj.thread_id === "string") {
      return sessionIdEvent(obj.thread_id);
    }

    // item.completed with agent_message → text + result
    if (
      obj.type === "item.completed" &&
      obj.item?.type === "agent_message" &&
      typeof obj.item.text === "string"
    ) {
      const { text } = obj.item;
      return [
        { type: "text", text },
        { type: "result", result: text },
      ];
    }

    // item.started with command_execution → tool call
    if (
      obj.type === "item.started" &&
      obj.item?.type === "command_execution" &&
      typeof obj.item.command === "string"
    ) {
      return [{ type: "tool_call", name: "Bash", args: obj.item.command }];
    }

    // Codex emits error events on stdout (not stderr) for auth failures,
    // rate limits, and API errors. Capture them as result events so the
    // Orchestrator's stderr-empty fallback can surface them to the user.
    if (obj.type === "error") {
      const msg = extractErrorMessage(obj);
      return msg ? [{ type: "result", result: msg }] : [];
    }

    // turn.failed is codex's terminal failure for the turn.
    if (obj.type === "turn.failed") {
      const msg = extractErrorMessage(obj);
      return [{ type: "error", message: msg ?? "codex turn failed" }];
    }

    // turn.completed carries token usage for the turn.
    if (obj.type === "turn.completed") {
      const usage = parseCodexUsage(obj.usage);
      return usage ? [{ type: "usage", usage }] : [];
    }
  } catch {
    // Not valid JSON — skip
  }
  return [];
};

/**
 * Options for `codex()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#codexoptions}
 */
export interface CodexOptions {
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Environment variables injected by this agent provider. */
  readonly env?: Record<string, string>;
  /** When false, session capture is disabled. Default: true. */
  readonly captureSessions?: boolean;
  /** Override Codex session directories for tests or non-standard installs. */
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxSessionsDir?: string;
  };
  /** Codex's `approvals_reviewer` config; `"auto_review"` has Codex's reviewer agent judge each approval request. */
  readonly approvalsReviewer?: "user" | "auto_review";
  /** Codex configuration, passed as `-c` overrides. */
  readonly config?: CodexConfig;
  /** More arguments for the print command, for flags Sandcastle has no option for. */
  readonly extraArgs?: readonly string[] | (() => readonly string[]);
}

/** The `codex exec` command for a print-mode run. */
const buildCodexPrintCommand = (
  model: string,
  options: CodexOptions | undefined,
  { prompt, resumeSession, forkSession }: AgentCommandOptions,
): PrintCommand => {
  const effortFlag = options?.effort
    ? ` -c ${shellEscape(`model_reasoning_effort="${options.effort}"`)}`
    : "";
  // auto_review only fires on interactive approvals, so the bypass flag is
  // dropped in favour of the on-request approval policy. The
  // danger-full-access sandbox disables Codex's own filesystem sandbox —
  // Sandcastle owns that boundary, and here the reviewer agent owns the
  // per-action approval boundary. Both go through `-c`, not `-a`/`-s`:
  // `codex exec` rejects `-a` (a top-level `codex` option), and `exec
  // resume`/`exec fork` reject `-s` as well (Codex 0.145 to 0.173).
  const approvalsFlags =
    options?.approvalsReviewer === "auto_review"
      ? [
          `approval_policy="on-request"`,
          `sandbox_mode="danger-full-access"`,
          `approvals_reviewer="auto_review"`,
        ]
          .map((override) => ` -c ${shellEscape(override)}`)
          .join("")
      : " --dangerously-bypass-approvals-and-sandbox";
  // Codex distinguishes fork from resume at the verb level — `codex exec
  // fork <id>` leaves the parent rollout intact; `codex exec resume <id>`
  // appends to it. See ADR 0018.
  let base: string;
  if (resumeSession && forkSession) {
    base = `codex exec fork ${shellEscape(resumeSession)}`;
  } else if (resumeSession) {
    base = `codex exec resume ${shellEscape(resumeSession)}`;
  } else {
    base = "codex exec";
  }
  const stdinArg = resumeSession ? " -" : "";
  const configFlags = codexConfigOverrides(options?.config)
    .map((override) => ` -c ${shellEscape(override)}`)
    .join("");
  return {
    command: `${base} --json${approvalsFlags} -m ${shellEscape(model)}${effortFlag}${configFlags}${renderExtraArgs(options?.extraArgs)}${stdinArg}`,
    stdin: prompt,
  };
};

const makeCodexProvider = (
  model: string,
  options: CodexOptions | undefined,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => ({
  name: "codex",
  env: options?.env ?? {},
  captureSessions: options?.captureSessions ?? true,
  sessionStorage: makeCodexSessionStorage(options),

  buildPrintCommand(commandOptions: AgentCommandOptions): PrintCommand {
    return buildCodexPrintCommand(model, options, commandOptions);
  },

  buildInteractiveArgs({ prompt }: AgentCommandOptions): string[] {
    const args = ["codex", "--model", model];
    if (prompt) args.push(prompt);
    return args;
  },

  parseStreamLine(line: string): ParsedStreamEvent[] {
    return parseCodexStreamLine(line);
  },

  parseSessionContextWindow(content: string): ContextWindow | undefined {
    return parseCodexSessionContextWindow(content);
  },
});

/**
 * The agent provider for Codex, running the given model.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#codex}
 */
export const codex = (
  model: string,
  options?: CodexOptions,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => {
  assertNoOwnedCodexKeys(options?.config);
  return makeCodexProvider(model, options);
};

// ---------------------------------------------------------------------------
// Cursor agent provider
// ---------------------------------------------------------------------------

/**
 * Options for `cursor()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#cursoroptions}
 */
export interface CursorOptions {
  /** More arguments for the print command, for flags Sandcastle has no option for. */
  readonly extraArgs?: readonly string[] | (() => readonly string[]);
  /** Environment variables injected by this agent provider. */
  readonly env?: Record<string, string>;
  /** When false, session capture is disabled. Default: true. */
  readonly captureSessions?: boolean;
  /** Override Cursor `chats` directories for tests or non-standard installs. */
  readonly sessionStorage?: {
    readonly hostChatsDir?: string;
    readonly sandboxChatsDir?: string;
  };
}

/**
 * A Cursor chat is one SQLite `store.db` under the chat dir of the cwd it ran
 * in, so it moves as a single binary file, unrewritten. The CLI resumes
 * (`--resume <id>`) but has no fork flag, so the provider declares
 * `canFork: false` (ADR 0021).
 */
const makeCursorSessionStorage = (
  options?: CursorOptions,
): AgentSessionStorage => {
  const hostDir = options?.sessionStorage?.hostChatsDir ?? cursorHostChatsDir();
  const sandboxDirOverride = options?.sessionStorage?.sandboxChatsDir;
  return {
    ...makeSessionFileStorage({
      hostRoot: hostDir,
      hostPath: (cwd, id) =>
        join(hostDir, cursorChatDirName(cwd), id, "store.db"),
      hostPathsById: (id, chatDirs) =>
        chatDirs.map((chatDir) => join(hostDir, chatDir, id, "store.db")),
      sandboxPath: (cwd, id, dirs) =>
        posix.join(
          sandboxDirOverride ?? posix.join(dirs.home, ".cursor", "chats"),
          cursorChatDirName(cwd),
          id,
          "store.db",
        ),
    }),
    canFork: false,
  };
};

/**
 * The agent provider for Cursor, running the given model.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#cursor}
 */
export const cursor = (
  model: string,
  options?: CursorOptions,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => ({
  name: "cursor",
  env: options?.env ?? {},
  captureSessions: options?.captureSessions ?? true,
  sessionStorage: makeCursorSessionStorage(options),

  buildPrintCommand({
    prompt,
    dangerouslySkipPermissions,
    resumeSession,
    forkSession,
  }: AgentCommandOptions): PrintCommand {
    if (resumeSession !== undefined && forkSession === true) {
      throw new ForkNotSupportedError({
        message:
          "cursor cannot fork a session: its CLI resumes but has no fork. Use resume() to continue the session in place.",
        agentProvider: "cursor",
      });
    }
    const forceFlag = dangerouslySkipPermissions ? " --force" : "";
    // `--resume` takes an optional value, so the id is bound with `=`.
    const resumeFlag =
      resumeSession === undefined
        ? ""
        : ` --resume=${shellEscape(resumeSession)}`;
    // With no prompt argument, print mode reads the prompt from stdin.
    return {
      command: `agent --print --output-format stream-json --model ${shellEscape(model)}${forceFlag}${resumeFlag}${renderExtraArgs(options?.extraArgs)}`,
      stdin: prompt,
    };
  },

  buildInteractiveArgs({
    prompt,
    dangerouslySkipPermissions,
  }: AgentCommandOptions): string[] {
    const args = ["agent", "--model", model];
    if (dangerouslySkipPermissions) args.push("--force");
    if (prompt) args.push(prompt);
    return args;
  },

  parseStreamLine(line: string): ParsedStreamEvent[] {
    return parseCursorStreamLine(line);
  },
});

// ---------------------------------------------------------------------------
// OpenCode agent provider
// ---------------------------------------------------------------------------

/** Maps OpenCode tool names to the input field containing the friendly display
 *  arg. Tools not listed here are still surfaced, falling back to a JSON dump of
 *  the whole input. The tool name is surfaced as-is (OpenCode's lowercase names). */
const OPENCODE_TOOL_ARG_FIELDS: Record<string, string> = {
  bash: "command",
  webfetch: "url",
  task: "description",
};

const parseOpenCodeStreamLine = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  try {
    const obj = JSON.parse(line);
    const { part } = obj;

    // step_start carries the session ID for the run.
    if (obj.type === "step_start" && typeof obj.sessionID === "string") {
      return sessionIdEvent(obj.sessionID);
    }

    // step_finish is one model call; part.tokens is that call's usage.
    if (obj.type === "step_finish" && part?.tokens) {
      const t = part.tokens;
      return contextWindowEvent(t.input, t.cache?.read, t.cache?.write);
    }

    // text event → assistant text. Emit both text (for streaming display) and
    // result (final message; the last result wins in the Orchestrator).
    if (
      obj.type === "text" &&
      part?.type === "text" &&
      typeof part.text === "string"
    ) {
      return [
        { type: "text", text: part.text },
        { type: "result", result: part.text },
      ];
    }

    // tool_use event → tool call. Tool name is in part.tool, args in
    // part.state.input. Gate on the completed status so intermediate
    // pending/running states don't surface duplicate tool calls.
    if (obj.type === "tool_use" && part?.type === "tool") {
      if (typeof part.tool !== "string") return [];
      const state = part.state as
        | { status?: string; input?: Record<string, unknown> }
        | undefined;
      if (state?.status !== "completed") return [];
      const { input } = state;
      if (!input) return [];
      const argField = OPENCODE_TOOL_ARG_FIELDS[part.tool];
      const argValue = argField === undefined ? undefined : input[argField];
      const args =
        typeof argValue === "string" ? argValue : JSON.stringify(input);
      return [{ type: "tool_call", name: part.tool, args }];
    }

    // OpenCode emits error events on stdout (not stderr) for auth failures,
    // rate limits, and API errors, and still exits 0 (opencode 1.3.13).
    if (obj.type === "error") {
      const msg = extractErrorMessage(obj);
      return msg ? [{ type: "error", message: msg }] : [];
    }

    // tool output, etc. → skip
  } catch {
    // Not valid JSON — skip
  }
  return [];
};

/**
 * Options for `opencode()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#opencodeoptions}
 */
export interface OpenCodeOptions {
  /** More arguments for the print command, for flags Sandcastle has no option for. */
  readonly extraArgs?: readonly string[] | (() => readonly string[]);
  /** Provider-specific reasoning effort variant (e.g. "high", "max", "low", "minimal"). */
  readonly variant?: string;
  /** The mode OpenCode runs in (OpenCode calls it an agent), passed as OpenCode's `--agent` flag. */
  readonly agent?: string;
  /** OpenCode configuration, passed in the `OPENCODE_CONFIG_CONTENT` environment variable. */
  readonly config?: OpenCodeConfig;
  /** Environment variables injected by this agent provider. */
  readonly env?: Record<string, string>;
  /** When false, session capture is disabled. Default: true. */
  readonly captureSessions?: boolean;
  /** Override where session exports live, for tests or non-standard installs. */
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxExportDir?: string;
  };
}

/** OpenCode v1 (`opencode-ai`) moves a session with top-level commands. */
const OPENCODE_V1_INTERCHANGE: SessionInterchange = {
  export: (id, path) =>
    `opencode export ${shellEscape(id)} > ${shellEscape(path)}`,
  import: (_id, path) => `opencode import ${shellEscape(path)}`,
};

/**
 * OpenCode v2 (`@opencode/cli`) moved them under `opencode session` and
 * rejects the v1 forms. `--standalone` runs them on a private server rather
 * than the background service, whose port a native sandbox shares with the
 * host's OpenCode.
 */
const OPENCODE_V2_INTERCHANGE: SessionInterchange = {
  export: (id, path) =>
    `opencode session export ${shellEscape(id)} --standalone > ${shellEscape(path)}`,
  import: (_id, path) =>
    `opencode session import ${shellEscape(path)} --standalone`,
};

/**
 * The major version in `opencode --version` output: `1` from v1's `1.19.6`,
 * `2` from v2's `opencode v2.4.3`. Undefined when there's no version in it.
 */
const openCodeMajorVersion = (output: string): number | undefined => {
  const major = /(?:^|[\sv])(?<major>\d+)\.\d+\.\d+/u.exec(output)?.groups?.[
    "major"
  ];
  return major === undefined ? undefined : Number(major);
};

/**
 * The interchange commands for the OpenCode CLI installed in the sandbox,
 * which may be either major version: a Docker image installs whichever the
 * Dockerfile names, and a native sandbox runs the host's. Anything not
 * reporting 2 or later gets the v1 commands, as before v2 existed.
 */
const openCodeInterchange = (
  handle: BindMountSandboxHandle,
): Promise<SessionInterchange> =>
  handle
    .exec("opencode --version")
    .then((result) =>
      result.exitCode === 0 && (openCodeMajorVersion(result.stdout) ?? 1) >= 2
        ? OPENCODE_V2_INTERCHANGE
        : OPENCODE_V1_INTERCHANGE,
    );

/**
 * OpenCode's sessions live in its SQLite database, so a session moves as the
 * JSON of OpenCode's export command, its documented interchange format:
 * exported in the sandbox after a run, and imported from the sandbox repo
 * before a resume (ADR 0022). The import keeps the session id and re-homes the
 * session to the importing project, so no rewrite is needed.
 */
const makeOpenCodeSessionStorage = (
  options?: OpenCodeOptions,
): AgentSessionStorage => {
  const hostDir =
    options?.sessionStorage?.hostSessionsDir ?? opencodeHostSessionsDir();
  const exportDirOverride = options?.sessionStorage?.sandboxExportDir;
  const hostPath = (id: string): string => join(hostDir, `${id}.json`);
  return makeSessionFileStorage({
    hostRoot: hostDir,
    hostPath: (_cwd, id) => hostPath(id),
    // A no-sandbox run resumes from OpenCode's own database, which can't be
    // queried by id from here; OpenCode reports an unknown id itself.
    hostPathsById: (id) => [hostPath(id), opencodeHostDatabase()],
    sandboxPath: (_cwd, id, dirs) =>
      posix.join(exportDirOverride ?? dirs.tmp, `${id}.json`),
    sandboxInterchange: openCodeInterchange,
  });
};

/**
 * `export NAME=value; ` statements for env that only the print command gets.
 * Agent env set this way doesn't reach `interactive()`, and noSandbox on
 * Windows parses this form back into the spawned process's env (see
 * `sandboxes/posixSimpleCommand.ts`).
 */
const renderPrintEnv = (env: Readonly<Record<string, string>>): string =>
  Object.entries(env)
    .map(([key, value]) => `export ${key}=${shellEscape(value)}; `)
    .join("");

const buildOpenCodePrintCommand = (
  model: string,
  options: OpenCodeOptions | undefined,
  {
    prompt,
    dangerouslySkipPermissions,
    resumeSession,
    forkSession,
  }: AgentCommandOptions,
): PrintCommand => {
  const printEnv = renderPrintEnv(openCodeConfigEnv(options?.config));
  const variantFlag = options?.variant
    ? ` --variant ${shellEscape(options.variant)}`
    : "";
  const agentFlag = options?.agent
    ? ` --agent ${shellEscape(options.agent)}`
    : "";
  const permissionsFlag = dangerouslySkipPermissions
    ? " --dangerously-skip-permissions"
    : "";
  // `--fork` copies the session to a new id before continuing, leaving the
  // parent untouched; it needs `--session`.
  const sessionFlags =
    resumeSession === undefined
      ? ""
      : ` --session ${shellEscape(resumeSession)}${forkSession === true ? " --fork" : ""}`;
  // `opencode run` appends a piped stdin to its message; with no message
  // argument, stdin is the whole prompt.
  return {
    command: `${printEnv}opencode run --format json --model ${shellEscape(model)}${variantFlag}${agentFlag}${permissionsFlag}${sessionFlags}${renderExtraArgs(options?.extraArgs)}`,
    stdin: prompt,
  };
};

/**
 * The agent provider for OpenCode, running the given model.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#opencode}
 */
export const opencode = (
  model: string,
  options?: OpenCodeOptions,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => {
  assertOneOpenCodeConfig(options?.config, options?.env);
  assertNoOwnedOpenCodeKeys(options?.config);
  return {
    name: "opencode",
    env: options?.env ?? {},
    captureSessions: options?.captureSessions ?? true,
    sessionStorage: makeOpenCodeSessionStorage(options),

    buildPrintCommand(commandOptions: AgentCommandOptions): PrintCommand {
      return buildOpenCodePrintCommand(model, options, commandOptions);
    },

    buildInteractiveArgs({ prompt }: AgentCommandOptions): string[] {
      const args = ["opencode", "--model", model];
      if (options?.agent) args.push("--agent", options.agent);
      // The TUI's seed-prompt flag is `--prompt` (long form only); `-p` is the
      // `opencode run`/`attach` basic-auth password flag, not a prompt seed.
      // Pre-fills the textbox but does not auto-submit (sst/opencode#3937).
      if (prompt) args.push("--prompt", prompt);
      return args;
    },

    parseStreamLine(line: string): ParsedStreamEvent[] {
      return parseOpenCodeStreamLine(line);
    },
  };
};

// ---------------------------------------------------------------------------
// GitHub Copilot CLI agent provider
// ---------------------------------------------------------------------------

/**
 * Parse one line of `copilot --output-format json` JSONL output.
 *
 * Schema (observed via `copilot -p ... --output-format json --model ...`):
 *
 * - `assistant.message_delta` — `{ data: { messageId, deltaContent } }`
 *   Streaming chunks of assistant text. Mapped to `text` events.
 *
 * - `assistant.message` — `{ data: { messageId, content, toolRequests, ... } }`
 *   The complete assistant message. We surface its `content` as a `result`
 *   event so the Orchestrator's "last result wins" buffer ends up holding
 *   the final assistant text. (Tool calls in `toolRequests` are surfaced
 *   separately via `tool.execution_start` events.)
 *
 * - `tool.execution_start` — `{ data: { toolCallId, toolName, arguments } }`
 *   Mapped to `tool_call` events for allowlisted tools. Copilot uses lowercase
 *   `bash`; we normalise to the existing `Bash` allowlist entry.
 *
 * - `session.usage_checkpoint` — `{ data: { accountingSnapshot } }`
 *   `lastCallInputTokens` becomes a `context_window` event.
 *
 * - `result` — `{ sessionId, exitCode, usage }`
 *   Terminal event. We surface `sessionId` as a `session_id` event.
 *
 * - `error` / `agent_error` — defensive: surface as an `error` event the same
 *   way Pi/OpenCode do, so the Orchestrator fails the run with its message.
 */
const parseCopilotStreamLine = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  try {
    const obj = JSON.parse(line);

    // Streaming text deltas
    if (
      obj.type === "assistant.message_delta" &&
      typeof obj.data?.deltaContent === "string"
    ) {
      return [{ type: "text", text: obj.data.deltaContent }];
    }

    // Tool execution start → tool_call (allowlisted tools only)
    if (obj.type === "tool.execution_start") {
      const rawName = obj.data?.toolName;
      if (typeof rawName !== "string") return [];
      // Copilot CLI uses lowercase "bash"; normalise to the shared allowlist.
      const toolName = rawName === "bash" ? "Bash" : rawName;
      const argField = TOOL_ARG_FIELDS[toolName];
      if (argField === undefined) return [];
      const args = obj.data?.arguments as Record<string, unknown> | undefined;
      if (!args) return [];
      const argValue = args[argField];
      if (typeof argValue !== "string") return [];
      return [{ type: "tool_call", name: toolName, args: argValue }];
    }

    // Final assistant message → result. Each assistant turn emits one of
    // these with the complete text; the Orchestrator's resultText is
    // last-write-wins, so the final turn ends up surfaced to callers.
    if (
      obj.type === "assistant.message" &&
      typeof obj.data?.content === "string" &&
      obj.data.content.length > 0
    ) {
      return [{ type: "result", result: obj.data.content }];
    }

    // usage_checkpoint comes once near the end of a run. Use the last call's
    // input, never modelMetrics[...].usage.inputTokens, which sums all calls.
    if (obj.type === "session.usage_checkpoint") {
      return contextWindowEvent(
        obj.data?.accountingSnapshot?.lastCallInputTokens,
      );
    }

    // Terminal result event carries the session id
    if (obj.type === "result" && typeof obj.sessionId === "string") {
      return sessionIdEvent(obj.sessionId);
    }

    // Defensive: surface error events as error events (matches Pi/OpenCode)
    if (obj.type === "error" || obj.type === "agent_error") {
      const msg = extractErrorMessage(obj);
      return msg ? [{ type: "error", message: msg }] : [];
    }
  } catch {
    // Not valid JSON — skip
  }
  return [];
};

/**
 * Options for `copilot()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#copilotoptions}
 */
export interface CopilotOptions {
  /** More arguments for the print command, for flags Sandcastle has no option for. */
  readonly extraArgs?: readonly string[] | (() => readonly string[]);
  /** Reasoning effort level, passed as Copilot's `--reasoning-effort` flag. */
  readonly effort?:
    | "none"
    | "minimal"
    | "low"
    | "medium"
    | "high"
    | "xhigh"
    | "max";
  /** Environment variables injected by this agent provider. */
  readonly env?: Record<string, string>;
  /** When false, session capture is disabled. Default: true. */
  readonly captureSessions?: boolean;
  /** Override Copilot `session-state` directories for tests or non-standard installs. */
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxSessionsDir?: string;
  };
}

/**
 * Copilot's session is one `events.jsonl` keyed by id alone, so it moves as a
 * single file. The CLI resumes (`--resume=<id>`) but has no fork flag, so the
 * provider declares `canFork: false` (ADR 0021).
 */
const makeCopilotSessionStorage = (
  options?: CopilotOptions,
): AgentSessionStorage => {
  const hostDir =
    options?.sessionStorage?.hostSessionsDir ?? copilotHostSessionsDir();
  const sandboxDirOverride = options?.sessionStorage?.sandboxSessionsDir;
  const hostPath = (id: string): string => join(hostDir, id, "events.jsonl");
  return {
    ...makeSessionFileStorage({
      hostRoot: hostDir,
      hostPath: (_cwd, id) => hostPath(id),
      hostPathsById: (id) => [hostPath(id)],
      sandboxPath: (_cwd, id, dirs) =>
        copilotSessionPath(
          sandboxDirOverride ??
            posix.join(dirs.home, ".copilot", "session-state"),
          id,
        ),
      rewrite: transferCopilotSession,
    }),
    canFork: false,
  };
};

/**
 * `--effort` is now only a hidden alias of `--reasoning-effort`; both
 * spellings parse on every Copilot that has the flag (1.0.10 onwards).
 */
const copilotEffortFlag = (effort: CopilotOptions["effort"]): string =>
  effort ? ` --reasoning-effort ${effort}` : "";

/**
 * The agent provider for the GitHub Copilot CLI, running the given model.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#copilot}
 */
export const copilot = (
  model: string,
  options?: CopilotOptions,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => ({
  name: "copilot",
  env: options?.env ?? {},
  captureSessions: options?.captureSessions ?? true,
  sessionStorage: makeCopilotSessionStorage(options),

  buildPrintCommand({
    prompt,
    dangerouslySkipPermissions,
    resumeSession,
    forkSession,
  }: AgentCommandOptions): PrintCommand {
    if (resumeSession !== undefined && forkSession === true) {
      throw new ForkNotSupportedError({
        message:
          "copilot cannot fork a session: its CLI resumes but has no fork. Use resume() to continue the session in place.",
        agentProvider: "copilot",
      });
    }
    const allowAll = dangerouslySkipPermissions ? " --allow-all-tools" : "";
    // `--resume` takes an optional value, so the id is bound with `=`.
    const resumeFlag =
      resumeSession === undefined
        ? ""
        : ` --resume=${shellEscape(resumeSession)}`;
    // A piped prompt runs non-interactively; `-p` would make it ignore stdin.
    return {
      command: `copilot --output-format json --model ${shellEscape(model)}${allowAll}${copilotEffortFlag(options?.effort)}${resumeFlag}${renderExtraArgs(options?.extraArgs)}`,
      stdin: prompt,
    };
  },

  buildInteractiveArgs({ prompt }: AgentCommandOptions): string[] {
    const args = ["copilot", "--model", model];
    // Seed the interactive session with `-i`/`--interactive`, NOT `-p`. The
    // `-p`/`--prompt` flag runs the prompt programmatically and exits after
    // completion; since interactive() attaches these args to the real TTY,
    // `-p` would print-and-exit instead of launching the TUI. `-i` starts an
    // interactive session and auto-executes the prompt without exiting.
    if (prompt) args.push("-i", prompt);
    return args;
  },

  parseStreamLine(line: string): ParsedStreamEvent[] {
    return parseCopilotStreamLine(line);
  },
});

// ---------------------------------------------------------------------------
// Mistral Vibe agent provider
// ---------------------------------------------------------------------------

/** `value[key]` when `value` is an object; undefined otherwise. */
const fieldOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;

/** `value[key]` when it is a string; undefined otherwise. */
const stringFieldOf = (value: unknown, key: string): string | undefined => {
  const field = fieldOf(value, key);
  return typeof field === "string" ? field : undefined;
};

/**
 * Vibe's tool kinds that map onto the shared display allowlist: the
 * Sandcastle tool name, and the field of Vibe's tool input to show.
 */
const VIBE_TOOL_CALLS: ReadonlyMap<
  string,
  { readonly name: string; readonly field: string }
> = new Map([
  ["shell", { name: "Bash", field: "command" }],
  ["web_search", { name: "WebSearch", field: "query" }],
  ["web_fetch", { name: "WebFetch", field: "url" }],
  ["subagent", { name: "Agent", field: "task" }],
  ["skill", { name: "Skill", field: "name" }],
]);

/** A Vibe `effect` entry (a completed tool call) as a `tool_call` event. */
const parseVibeEffect = (entry: unknown): ParsedStreamEvent[] => {
  const detail = fieldOf(entry, "detail");
  const kind = stringFieldOf(detail, "kind");
  const tool = kind === undefined ? undefined : VIBE_TOOL_CALLS.get(kind);
  if (tool === undefined) return [];
  const args = stringFieldOf(fieldOf(detail, "input"), tool.field);
  return args === undefined
    ? []
    : [{ type: "tool_call", name: tool.name, args }];
};

/** The text blocks of a Vibe message, joined as Vibe joins them. */
const vibeMessageText = (entry: unknown): string => {
  const content = fieldOf(entry, "content");
  if (!Array.isArray(content)) return "";
  return content
    .filter((block: unknown) => stringFieldOf(block, "type") === "text")
    .map((block: unknown) => stringFieldOf(block, "text") ?? "")
    .join("\n\n");
};

/**
 * A Vibe assistant `message` entry as `text` and `result` events. Vibe
 * streams whole messages, not deltas; a message it discarded (a draft cut
 * off at a limit) is not the agent's reply.
 */
const parseVibeAssistantMessage = (entry: unknown): ParsedStreamEvent[] => {
  if (stringFieldOf(fieldOf(entry, "outcome"), "type") === "discarded") {
    return [];
  }
  const text = vibeMessageText(entry);
  return text.trim() === ""
    ? []
    : [
        { type: "text", text },
        { type: "result", result: text },
      ];
};

/** A Vibe `message` entry: the user's opens the run and names its session. */
const parseVibeMessage = (entry: unknown): ParsedStreamEvent[] => {
  const role = stringFieldOf(entry, "role");
  if (role === "assistant") return parseVibeAssistantMessage(entry);
  const sessionId = stringFieldOf(entry, "sessionId");
  return role === "user" && sessionId !== undefined
    ? sessionIdEvent(sessionId)
    : [];
};

/**
 * Parse one line of `vibe -p --output streaming` (mistral-vibe 3.2.3): one
 * completed history entry per line, each carrying `sessionId` and a `type`.
 * `message` entries are the user's prompt and the agent's replies; `effect`
 * entries are tool calls. Reasoning, notices and anything else are skipped.
 * Vibe puts errors on stderr and reports them by exit code, so the stream
 * carries none, and it streams no per-call token counts.
 */
const parseVibeStreamLine = (line: string): ParsedStreamEvent[] => {
  if (!line.startsWith("{")) return [];
  let entry: unknown;
  try {
    entry = JSON.parse(line);
  } catch {
    return [];
  }
  const type = stringFieldOf(entry, "type");
  if (type === "message") return parseVibeMessage(entry);
  if (type === "effect") return parseVibeEffect(entry);
  return [];
};

/**
 * Options for `vibe()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#vibeoptions}
 */
export interface VibeOptions {
  /** More arguments for the print command, for flags Sandcastle has no option for. */
  readonly extraArgs?: readonly string[] | (() => readonly string[]);
  /** Thinking level for a new session, passed as Vibe's `--thinking` flag. */
  readonly thinking?: "off" | "low" | "medium" | "high" | "xhigh" | "max";
  /** Environment variables injected by this agent provider. */
  readonly env?: Record<string, string>;
  /** When false, session capture is disabled. Default: true. */
  readonly captureSessions?: boolean;
  /** Override where sessions live, for tests or non-standard installs. */
  readonly sessionStorage?: {
    readonly hostSessionsDir?: string;
    readonly sandboxSessionsDir?: string;
  };
}

/**
 * Moves a Vibe session as one tar: the session's directory, and the plugin
 * store a resume rebuilds the session's pinned plugins from.
 */
const vibeInterchange = (store: string): SessionInterchange => ({
  export: (id, path) =>
    `cd ${shellEscape(store)} && tar -cf ${shellEscape(path)} ${shellEscape(`unified/${id}`)}$(test -d plugins && printf ' plugins')`,
  import: (_id, path) =>
    `mkdir -p ${shellEscape(store)} && tar -xf ${shellEscape(path)} -C ${shellEscape(store)}`,
});

/**
 * Vibe's session is a hash-chained directory under
 * `~/.vibe/logs/session/unified/<id>/`, so it moves as a tar, made and
 * unpacked inside the sandbox. Nothing in it can be rewritten: a resumed
 * session runs its tools in the directory it started in, which in Docker is
 * always the same. The CLI resumes but has no fork, so `canFork` is false.
 */
const makeVibeSessionStorage = (options?: VibeOptions): AgentSessionStorage => {
  const hostDir =
    options?.sessionStorage?.hostSessionsDir ?? vibeHostSessionsDir();
  const storeOverride = options?.sessionStorage?.sandboxSessionsDir;
  const hostPath = (id: string): string => join(hostDir, `${id}.tar`);
  const store = (home: string): string =>
    storeOverride ?? posix.join(home, ".vibe", "logs", "session");
  return {
    ...makeSessionFileStorage({
      hostRoot: hostDir,
      hostPath: (_cwd, id) => hostPath(id),
      // A no-sandbox run resumes from Vibe's own store on the host.
      hostPathsById: (id) => [hostPath(id), vibeHostSessionDir(id)],
      sandboxPath: (_cwd, id, dirs) => posix.join(dirs.tmp, `${id}.tar`),
      sandboxInterchange: (handle) =>
        Promise.resolve(vibeInterchange(store(sandboxDirsOf(handle).home))),
    }),
    canFork: false,
  };
};

/** The print command's flags for a new session, or for resuming one. */
const vibeSessionFlags = (
  model: string,
  options: VibeOptions | undefined,
  resumeSession: string | undefined,
): string => {
  // Vibe takes the model and thinking level only for a new session, which
  // Sandcastle names itself so its id is known before Vibe prints anything.
  if (resumeSession !== undefined) {
    return ` --resume ${shellEscape(resumeSession)}`;
  }
  const thinking =
    options?.thinking === undefined ? "" : ` --thinking ${options.thinking}`;
  return ` --model ${shellEscape(model)}${thinking} --session-id ${crypto.randomUUID()}`;
};

const buildVibePrintCommand = (
  model: string,
  options: VibeOptions | undefined,
  {
    prompt,
    dangerouslySkipPermissions,
    resumeSession,
    forkSession,
  }: AgentCommandOptions,
): PrintCommand => {
  if (resumeSession !== undefined && forkSession === true) {
    throw new ForkNotSupportedError({
      message:
        "vibe cannot fork a session: its CLI resumes but has no fork. Use resume() to continue the session in place.",
      agentProvider: "vibe",
    });
  }
  const autoApprove = dangerouslySkipPermissions ? " --auto-approve" : "";
  // `-p` with no text reads the prompt from stdin. `--trust` trusts the
  // working directory for this run only.
  return {
    command: `vibe -p --output streaming --trust${autoApprove}${vibeSessionFlags(model, options, resumeSession)}${renderExtraArgs(options?.extraArgs)}`,
    stdin: prompt,
  };
};

/**
 * The agent provider for Mistral Vibe, running the given model.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#vibe}
 */
export const vibe = (
  model: string,
  options?: VibeOptions,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => ({
  name: "vibe",
  env: options?.env ?? {},
  captureSessions: options?.captureSessions ?? true,
  sessionStorage: makeVibeSessionStorage(options),

  buildPrintCommand(commandOptions: AgentCommandOptions): PrintCommand {
    return buildVibePrintCommand(model, options, commandOptions);
  },

  buildInteractiveArgs({
    prompt,
    dangerouslySkipPermissions,
  }: AgentCommandOptions): string[] {
    const args = ["vibe", "--model", model];
    if (options?.thinking !== undefined) {
      args.push("--thinking", options.thinking);
    }
    if (dangerouslySkipPermissions) args.push("--auto-approve");
    args.push("--trust");
    // A positional prompt seeds the TUI and submits it.
    if (prompt) args.push(prompt);
    return args;
  },

  parseStreamLine(line: string): ParsedStreamEvent[] {
    return parseVibeStreamLine(line);
  },
});

// ---------------------------------------------------------------------------
// Claude Code agent provider
// ---------------------------------------------------------------------------

/**
 * Options for `claudeCode()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#claudecodeoptions}
 */
export interface ClaudeCodeOptions {
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Environment variables injected by this agent provider. */
  readonly env?: Record<string, string>;
  /** When false, session capture is disabled. Default: true. */
  readonly captureSessions?: boolean;
  /** Override Claude session directories for tests or non-standard installs. */
  readonly sessionStorage?: {
    readonly hostProjectsDir?: string;
    readonly sandboxProjectsDir?: string;
  };
  /** Passed as Claude Code's `--permission-mode` flag, in place of `--dangerously-skip-permissions`. */
  readonly permissionMode?:
    | "default"
    | "acceptEdits"
    | "plan"
    | "auto"
    | "dontAsk"
    | "bypassPermissions"
    | "manual";
  /** Passed as Claude Code's `--max-budget-usd`, a spend cap in US dollars for each print command. */
  readonly maxBudgetUsd?: number;
  /** Passed as Claude Code's `--max-turns`, a cap on agentic turns for each print command. */
  readonly maxTurns?: number;
  /** Claude Code configuration, passed as one `--settings` flag. */
  readonly config?: ClaudeCodeConfig;
  /** More arguments for the print command, for flags Sandcastle has no option for. */
  readonly extraArgs?: readonly string[] | (() => readonly string[]);
}

/** The `claude --print` command for a print-mode run. */
const buildClaudePrintCommand = (
  model: string,
  options: ClaudeCodeOptions | undefined,
  {
    prompt,
    dangerouslySkipPermissions,
    resumeSession,
    forkSession,
  }: AgentCommandOptions,
): PrintCommand => {
  // permissionMode and --dangerously-skip-permissions are mutually exclusive
  // on Claude's CLI; an explicit mode on the provider takes precedence over
  // Sandcastle's default bypass.
  const skipPermissionsFlag = dangerouslySkipPermissions
    ? " --dangerously-skip-permissions"
    : "";
  const permissionFlag = options?.permissionMode
    ? ` --permission-mode ${options.permissionMode}`
    : skipPermissionsFlag;
  const effortFlag = options?.effort ? ` --effort ${options.effort}` : "";
  const maxTurnsFlag =
    options?.maxTurns === undefined ? "" : ` --max-turns ${options.maxTurns}`;
  const maxBudgetFlag =
    options?.maxBudgetUsd === undefined
      ? ""
      : ` --max-budget-usd ${options.maxBudgetUsd}`;
  const resumeFlag = resumeSession
    ? ` --resume ${shellEscape(resumeSession)}`
    : "";
  // --fork-session is meaningful only alongside --resume; it tells Claude
  // to write the continuation as a new session rather than mutating the
  // resumed one. See ADR 0018.
  const forkFlag = resumeSession && forkSession ? " --fork-session" : "";
  const configFlag = renderExtraArgs(claudeCodeConfigArgs(options?.config));
  return {
    command: `claude --print --verbose${permissionFlag} --output-format stream-json --model ${shellEscape(model)}${effortFlag}${maxTurnsFlag}${maxBudgetFlag}${resumeFlag}${forkFlag}${configFlag}${renderExtraArgs(options?.extraArgs)}`,
    stdin: prompt,
  };
};

/** The token usage of the last assistant message in a Claude session JSONL. */
const parseClaudeSessionUsage = (
  content: string,
): IterationUsage | undefined => {
  const lines = content.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.startsWith("{")) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.type === "assistant" && obj.message?.usage) {
        const u = obj.message.usage;
        if (
          typeof u.input_tokens === "number" &&
          typeof u.cache_creation_input_tokens === "number" &&
          typeof u.cache_read_input_tokens === "number" &&
          typeof u.output_tokens === "number"
        ) {
          return {
            inputTokens: u.input_tokens,
            cacheCreationInputTokens: u.cache_creation_input_tokens,
            cacheReadInputTokens: u.cache_read_input_tokens,
            outputTokens: u.output_tokens,
          };
        }
      }
    } catch {
      // Not valid JSON — skip
    }
  }
  return undefined;
};

/** Throw when `maxBudgetUsd` or `maxTurns` could only fail the agent's first call. */
const validateClaudeLimits = (options: ClaudeCodeOptions | undefined): void => {
  const budget = options?.maxBudgetUsd;
  if (budget !== undefined && !(Number.isFinite(budget) && budget > 0)) {
    throw new Error(
      `claudeCode(): maxBudgetUsd must be a positive, finite number of US dollars. Received: ${budget}`,
    );
  }
  const turns = options?.maxTurns;
  if (turns !== undefined && !(Number.isInteger(turns) && turns > 0)) {
    throw new Error(
      `claudeCode(): maxTurns must be a positive integer. Received: ${turns}`,
    );
  }
};

const makeClaudeCodeProvider = (
  model: string,
  options: ClaudeCodeOptions | undefined,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => ({
  name: "claude-code",
  env: options?.env ?? {},
  captureSessions: options?.captureSessions ?? true,
  sessionStorage: makeClaudeSessionStorage(options),

  buildPrintCommand(commandOptions: AgentCommandOptions): PrintCommand {
    return buildClaudePrintCommand(model, options, commandOptions);
  },

  buildInteractiveArgs({
    prompt,
    dangerouslySkipPermissions,
  }: AgentCommandOptions): string[] {
    const args = ["claude"];
    if (options?.permissionMode) {
      args.push("--permission-mode", options.permissionMode);
    } else if (dangerouslySkipPermissions) {
      args.push("--dangerously-skip-permissions");
    }
    args.push("--model", model);
    if (options?.effort) args.push("--effort", options.effort);
    if (prompt) args.push(prompt);
    return args;
  },

  parseStreamLine(line: string): ParsedStreamEvent[] {
    return [...parseStreamJsonLine(line), ...parseClaudeContextWindow(line)];
  },

  parseSessionUsage(content: string): IterationUsage | undefined {
    return parseClaudeSessionUsage(content);
  },
});

/**
 * The agent provider for Claude Code, running the given model.
 *
 * @see {@link https://www.aihero.dev/sandcastle/agent-provider-api#claudecode}
 */
export const claudeCode = (
  model: string,
  options?: ClaudeCodeOptions,
): AgentProvider & { readonly sessionStorage: AgentSessionStorage } => {
  validateClaudeLimits(options);
  assertNoOwnedClaudeCodeKeys(options?.config);
  return makeClaudeCodeProvider(model, options);
};
