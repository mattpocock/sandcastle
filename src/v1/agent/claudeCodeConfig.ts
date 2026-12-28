import type { OwnedConfigKey } from "./agentConfigOwnedKeys.js";
import { assertNoOwnedConfigKeys } from "./agentConfigOwnedKeys.js";
import type { ClaudeCodeSettingsJson } from "../../generated/claudeCodeConfig.js";

/**
 * `T` without the keys `K`. Unlike `Omit`, it keeps an index signature next to
 * the known keys: `Omit` maps over `keyof T`, which an index signature
 * collapses to `string`, so every known key would be lost.
 */
type Without<T, K extends PropertyKey> = {
  [P in keyof T as P extends K ? never : P]: T[P];
};

type Permissions = NonNullable<ClaudeCodeSettingsJson["permissions"]>;

/** Claude Code's `permissions`, minus the mode Sandcastle sets. */
interface ClaudeCodePermissionsConfig
  extends Without<Permissions, "defaultMode"> {
  /** Set with `claudeCode()`'s `permissionMode` option instead. */
  readonly defaultMode?: never;
}

/**
 * Claude Code configuration: any key of Claude Code's `settings.json`, as an
 * object. Sandcastle sends it as Claude Code's `--settings '<json>'`.
 * Generated from `interface Settings` in a pinned
 * `@anthropic-ai/claude-agent-sdk` (the CLI version is in the agent providers
 * docs and in `src/generated/claudeCodeConfig.ts`). Keeps upstream's
 * `[k: string]: unknown` index signature, so a key newer than the generated
 * type still type-checks.
 *
 * The keys Sandcastle sets itself are typed `never`, so setting one is a type
 * error even through the index signature: `model`, `effortLevel`, `env` and
 * `permissions.defaultMode`. Set them with `claudeCode(model)`, `effort`,
 * `env` and `permissionMode`.
 */
export interface ClaudeCodeConfig
  extends Without<
    ClaudeCodeSettingsJson,
    "model" | "effortLevel" | "env" | "permissions"
  > {
  /** Set with `claudeCode(model)` instead. */
  readonly model?: never;
  /** Set with `claudeCode()`'s `effort` option instead. */
  readonly effortLevel?: never;
  /** Set with `claudeCode()`'s `env` option instead. */
  readonly env?: never;
  /**
   * Permission rules and settings. `defaultMode` is set with `claudeCode()`'s
   * `permissionMode` option instead.
   */
  readonly permissions?: ClaudeCodePermissionsConfig;
}

const CLAUDE_CODE_OWNED: readonly OwnedConfigKey[] = [
  { path: ["model"], use: "`claudeCode(model)`" },
  { path: ["effortLevel"], use: "the `effort` option" },
  { path: ["env"], use: "the `env` option" },
  { path: ["permissions", "defaultMode"], use: "the `permissionMode` option" },
];

/** Throws when `config` sets a key Sandcastle sets itself. */
export const assertNoOwnedClaudeCodeKeys = (
  config: ClaudeCodeConfig | undefined,
): void => {
  assertNoOwnedConfigKeys("claudeCode", config, CLAUDE_CODE_OWNED);
};

/**
 * The `--settings` flag for Claude Code configuration, unquoted: the flag and
 * the configuration's JSON. Nothing when there is nothing to set.
 */
export const claudeCodeConfigArgs = (
  config: ClaudeCodeConfig | undefined,
): string[] => {
  const json = JSON.stringify(config ?? {});
  return json === "{}" ? [] : ["--settings", json];
};
