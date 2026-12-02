import type { OpenCodeSdkConfig } from "./generated/openCodeConfig.js";

/**
 * OpenCode configuration: any key of OpenCode's `opencode.json`, as an object.
 * Generated from the `v2` `Config` type of a pinned `@opencode-ai/sdk`, the
 * same schema `opencode.ai/config.json` serves (the CLI version is in the
 * agent providers docs and in `src/generated/openCodeConfig.ts`). Strict at
 * the top level, so an unknown key there is a type error.
 */
export type OpenCodeConfig = OpenCodeSdkConfig;

/** The environment variable OpenCode reads inline configuration from. */
const OPENCODE_CONFIG_CONTENT = "OPENCODE_CONFIG_CONTENT";

/**
 * The opencode provider's env: `env`, plus `config` as JSON in
 * `OPENCODE_CONFIG_CONTENT`. Throws when both set that variable.
 */
export const openCodeEnv = (
  config: OpenCodeConfig | undefined,
  env: Readonly<Record<string, string>> | undefined,
): Record<string, string> => {
  if (config === undefined) return { ...env };
  if (env !== undefined && OPENCODE_CONFIG_CONTENT in env) {
    throw new Error(
      `opencode(): pass OpenCode configuration through either \`config\` or \`env.${OPENCODE_CONFIG_CONTENT}\`, not both. \`config\` is sent as ${OPENCODE_CONFIG_CONTENT}, so one would overwrite the other.`,
    );
  }
  return { ...env, [OPENCODE_CONFIG_CONTENT]: JSON.stringify(config) };
};
