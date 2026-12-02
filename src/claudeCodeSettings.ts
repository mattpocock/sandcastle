import type { ClaudeCodeSettingsJson } from "./generated/claudeCodeSettings.js";

/**
 * Claude Code settings: any key of Claude Code's `settings.json`, as an
 * object. Generated from `interface Settings` in a pinned
 * `@anthropic-ai/claude-agent-sdk` (the matching CLI version is in the agent
 * providers docs and in `src/generated/claudeCodeSettings.ts`). Keeps
 * upstream's `[k: string]: unknown` index signature, so a key newer than the
 * generated type still type-checks.
 */
export type ClaudeCodeSettings = ClaudeCodeSettingsJson;

/**
 * The `--settings` flag for Claude Code settings, unquoted: the flag and the
 * settings' JSON. Nothing when there is nothing to set.
 */
export const claudeCodeSettingsArgs = (
  settings: ClaudeCodeSettings | undefined,
): string[] => {
  const json = JSON.stringify(settings ?? {});
  return json === "{}" ? [] : ["--settings", json];
};
