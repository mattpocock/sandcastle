import type {
  ClaudeCodeOptions,
  CodexOptions,
  CopilotOptions,
  CursorOptions,
  OpenCodeOptions,
  PiOptions,
} from "./agent/AgentProvider.js";
import type { ClaudeCodeConfig } from "./agent/claudeCodeConfig.js";
import type { CodexConfig } from "./agent/codexConfig.js";
import type { OpenCodeConfig } from "./agent/openCodeConfig.js";
import { agentFromDescriptor } from "./agentFromDescriptor.js";
import { acceptsInput } from "./agentInput.js";
import type { AgentDescriptor } from "./supervisorProtocol.js";

// Agents run inside the sandbox, under the session supervisor, so a session
// names its agent by id plus options: a value that can cross into the
// sandbox. Each factory below records that descriptor; the supervisor
// rebuilds the agent from it. Custom agent providers can't cross, because
// their functions can't.

/** The built-in agents' ids. */
export type AgentName =
  | "claude-code"
  | "codex"
  | "cursor"
  | "opencode"
  | "copilot"
  | "pi";

/** A built-in agent and model for a session. Make one with `claudeCode()` and friends. */
export interface AgentProvider {
  /** The agent's id, e.g. `"claude-code"`. */
  readonly name: AgentName;
  /** The model it runs. */
  readonly model: string;
  /**
   * Whether its sessions take messages while they run, through `send()`.
   * Only `claudeCode()` (and a fake agent in its format) does.
   */
  readonly acceptsInput: boolean;
}

// v1's own agent options: 0.x's minus `captureSessions` and `sessionStorage`,
// which only applied to 0.x's host-side session capture. v1 writes nothing
// to the host. `extraArgs` is a list only, not 0.x's list or function: a
// function can't cross into the sandbox. Each factory below checks its options
// still fit the 0.x provider the supervisor rebuilds the agent with.

/** Options for `claudeCode()`. */
export interface ClaudeCodeAgentOptions {
  /** Environment variables the agent's process gets, on top of the sandbox's. */
  readonly env?: Readonly<Record<string, string>>;
  /** Reasoning effort level. */
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /**
   * Claude's `--permission-mode` flag. When set, it replaces the default
   * `--dangerously-skip-permissions`.
   */
  readonly permissionMode?:
    | "default"
    | "acceptEdits"
    | "plan"
    | "auto"
    | "dontAsk"
    | "bypassPermissions"
    | "manual";
  /**
   * Stop a session's agent once its estimated spend reaches this many US
   * dollars: Claude's `--max-budget-usd` flag. Each session has its own cap, a
   * continued one too, and spend can pass it slightly.
   */
  readonly maxBudgetUsd?: number;
  /**
   * Stop a session's agent after this many agentic turns: Claude's
   * `--max-turns` flag. Each session has its own count, a continued one too.
   */
  readonly maxTurns?: number;
  /**
   * Claude Code configuration: any key of Claude Code's `settings.json`, such
   * as `permissions` or `hooks`. Passed as Claude Code's `--settings
   * '<json>'`, which is merged over the user's and the project's settings. A
   * `--settings` in `extraArgs` replaces this one wholesale. Rejects the keys
   * set with this function's own arguments (`model`, `effortLevel`, `env`,
   * `permissions.defaultMode`), and throws if one is set anyway.
   */
  readonly config?: ClaudeCodeConfig;
  /**
   * Extra arguments for the `claude --print` command, for flags Sandcastle has
   * no option for (e.g. `["--mcp-config", "mcp.json"]`). Each is shell-quoted
   * and added after Sandcastle's own flags. Don't repeat a flag Sandcastle
   * already passes.
   */
  readonly extraArgs?: readonly string[];
}

/** Options for `codex()`. */
export interface CodexAgentOptions {
  /** Environment variables the agent's process gets, on top of the sandbox's. */
  readonly env?: Readonly<Record<string, string>>;
  /** Reasoning effort level. */
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /**
   * Codex's `approvals_reviewer` config key. `"auto_review"` swaps the
   * default `--dangerously-bypass-approvals-and-sandbox` for
   * `-c approval_policy="on-request"` and
   * `-c sandbox_mode="danger-full-access"`.
   */
  readonly approvalsReviewer?: "user" | "auto_review";
  /**
   * Codex configuration: any key of Codex's `config.toml`, as a nested object.
   * Each value is passed as a `-c key=<TOML>` override, before `extraArgs`, so
   * a `-c` there wins. Omits the keys set with this function's own arguments
   * (`model`, `model_reasoning_effort`, `approval_policy`, `sandbox_mode`,
   * `approvals_reviewer`), and throws if one is set anyway.
   */
  readonly config?: CodexConfig;
  /**
   * Extra arguments for the `codex exec` command, for flags Sandcastle has no
   * option for (e.g. `["-c", 'developer_instructions="..."']`). Each is
   * shell-quoted and added after Sandcastle's own flags. A continued session
   * runs `codex exec resume`, which rejects some flags `codex exec` takes
   * (such as `-s` and `--add-dir`); `-c` works on both. Don't repeat a flag
   * Sandcastle already passes.
   */
  readonly extraArgs?: readonly string[];
}

/** Options for `cursor()`. */
export interface CursorAgentOptions {
  /** Environment variables the agent's process gets, on top of the sandbox's. */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Extra arguments for the `agent --print` command, for flags Sandcastle has
   * no option for (e.g. `["--approve-mcps"]`). Each is shell-quoted and added
   * after Sandcastle's own flags. Don't repeat a flag Sandcastle already
   * passes.
   */
  readonly extraArgs?: readonly string[];
}

/** Options for `opencode()`. */
export interface OpenCodeAgentOptions {
  /** Environment variables the agent's process gets, on top of the sandbox's. */
  readonly env?: Readonly<Record<string, string>>;
  /** Provider-specific reasoning effort variant (e.g. "high", "max", "low", "minimal"). */
  readonly variant?: string;
  /** Named OpenCode agent/mode to run, OpenCode's own `--agent` flag (e.g. "build", "plan"). */
  readonly agent?: string;
  /**
   * OpenCode configuration: any key of `opencode.json`, as an object. Passed
   * as JSON in the `OPENCODE_CONFIG_CONTENT` environment variable, over any
   * the session's or the sandbox's env sets, and OpenCode deep-merges it over
   * the repo's own `opencode.json`. Throws if this function's `env` sets that
   * variable too. Omits the keys set with its own arguments (`model` and
   * `default_agent`), and throws if one is set anyway.
   */
  readonly config?: OpenCodeConfig;
  /**
   * Extra arguments for the `opencode run` command, for flags Sandcastle has
   * no option for (e.g. `["--file", "notes.md"]`). Each is shell-quoted and
   * added after Sandcastle's own flags. Don't repeat a flag Sandcastle already
   * passes.
   */
  readonly extraArgs?: readonly string[];
}

/** Options for `copilot()`. */
export interface CopilotAgentOptions {
  /** Environment variables the agent's process gets, on top of the sandbox's. */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Reasoning effort level, the CLI's `--reasoning-effort` flag. Which levels
   * work depends on the model and the Copilot version.
   */
  readonly effort?:
    | "none"
    | "minimal"
    | "low"
    | "medium"
    | "high"
    | "xhigh"
    | "max";
  /**
   * Extra arguments for the `copilot` print command, for flags Sandcastle has no
   * option for (e.g. `["--max-ai-credits", "30"]`). Each is shell-quoted and
   * added after Sandcastle's own flags. Don't repeat a flag Sandcastle already
   * passes.
   */
  readonly extraArgs?: readonly string[];
}

/** Options for `pi()`. */
export interface PiAgentOptions {
  /** Environment variables the agent's process gets, on top of the sandbox's. */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Reasoning effort level, the CLI's `--thinking` flag. Left out, pi uses
   * its own default (`medium`), which some models reject: pass `"off"` for
   * those.
   */
  readonly thinking?:
    | "off"
    | "minimal"
    | "low"
    | "medium"
    | "high"
    | "xhigh"
    | "max";
  /**
   * Extra arguments for the `pi -p` command, for flags Sandcastle has no
   * option for (e.g. `["--approve"]`). Each is shell-quoted and added after
   * Sandcastle's own flags. Don't repeat a flag Sandcastle already passes.
   */
  readonly extraArgs?: readonly string[];
}

const descriptors = new WeakMap<AgentProvider, AgentDescriptor>();

/** Records how the supervisor rebuilds `agent`. */
export const registerAgent = (descriptor: AgentDescriptor): AgentProvider => {
  const agent: AgentProvider = {
    name: descriptor.id,
    model: descriptor.model,
    acceptsInput: acceptsInput(descriptor.id),
  };
  descriptors.set(agent, descriptor);
  return agent;
};

/** How the supervisor rebuilds `agent`; throws for an agent not made by a built-in factory. */
export const agentDescriptor = (agent: AgentProvider): AgentDescriptor => {
  const descriptor = descriptors.get(agent);
  if (descriptor === undefined) {
    throw new TypeError(
      "session: `agent` must come from a built-in agent factory (claudeCode(), codex(), cursor(), opencode(), copilot() or pi()) of @ai-hero/sandcastle/v1. Custom agent providers can't run inside the sandbox.",
    );
  }
  return descriptor;
};

const make = (
  id: AgentName,
  model: string,
  options: { readonly extraArgs?: unknown } | undefined,
): AgentProvider => {
  // The type has no function form, but 0.x does, and the JSON the sandbox is
  // sent would drop one silently: a spending cap in it would never apply.
  if (typeof options?.extraArgs === "function") {
    throw new TypeError(
      `${id}: \`extraArgs\` must be a list. A function can't run inside the sandbox.`,
    );
  }
  const descriptor = { id, model, options: { ...options } };
  // Built here too, only so that options it rejects throw in the caller's
  // code rather than in the sandbox once a session starts.
  agentFromDescriptor(descriptor);
  return registerAgent(descriptor);
};

/** Claude Code (`claude`). */
export const claudeCode = (
  model: string,
  options?: ClaudeCodeAgentOptions,
): AgentProvider =>
  make("claude-code", model, options satisfies ClaudeCodeOptions | undefined);

/** OpenAI's Codex CLI (`codex`). */
export const codex = (
  model: string,
  options?: CodexAgentOptions,
): AgentProvider =>
  make("codex", model, options satisfies CodexOptions | undefined);

/** Cursor's agent CLI (`agent`). */
export const cursor = (
  model: string,
  options?: CursorAgentOptions,
): AgentProvider =>
  make("cursor", model, options satisfies CursorOptions | undefined);

/** OpenCode (`opencode`). */
export const opencode = (
  model: string,
  options?: OpenCodeAgentOptions,
): AgentProvider =>
  make("opencode", model, options satisfies OpenCodeOptions | undefined);

/** GitHub Copilot CLI (`copilot`). */
export const copilot = (
  model: string,
  options?: CopilotAgentOptions,
): AgentProvider =>
  make("copilot", model, options satisfies CopilotOptions | undefined);

/** Pi (`pi`). */
export const pi = (model: string, options?: PiAgentOptions): AgentProvider =>
  make("pi", model, options satisfies PiOptions | undefined);
