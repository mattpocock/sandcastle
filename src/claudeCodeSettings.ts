import type { ClaudeCodeSettings } from "./generated/claudeCodeSettings.js";

export type { ClaudeCodeSettings } from "./generated/claudeCodeSettings.js";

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
