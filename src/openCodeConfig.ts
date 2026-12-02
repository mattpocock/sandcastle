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
 * Throws when `config` and `env.OPENCODE_CONFIG_CONTENT` are both set: one
 * would silently overwrite the other.
 */
export const assertOneOpenCodeConfig = (
  config: OpenCodeConfig | undefined,
  env: Readonly<Record<string, string>> | undefined,
): void => {
  if (
    config !== undefined &&
    env !== undefined &&
    OPENCODE_CONFIG_CONTENT in env
  ) {
    throw new Error(
      `opencode(): pass OpenCode configuration through either \`config\` or \`env.${OPENCODE_CONFIG_CONTENT}\`, not both. \`config\` is sent as ${OPENCODE_CONFIG_CONTENT}, so one would overwrite the other.`,
    );
  }
};

/**
 * The print command's env for `config`: OPENCODE_CONFIG_CONTENT and the
 * config as JSON, or nothing without config.
 */
export const openCodeConfigEnv = (
  config: OpenCodeConfig | undefined,
): Readonly<Record<string, string>> =>
  config === undefined
    ? {}
    : { [OPENCODE_CONFIG_CONTENT]: JSON.stringify(config) };
