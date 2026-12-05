/**
 * The options of the Vercel sandbox provider (`./vercel.ts`): the installed
 * `@vercel/sandbox` SDK's own `Sandbox.create()` params, and how they become
 * the params `vercel()` creates a sandbox with.
 */

import type { Sandbox } from "@vercel/sandbox";
import { assertNoOwnedOptions } from "../agentConfigOwnedKeys.js";
import type { OwnedConfigKey } from "../agentConfigOwnedKeys.js";
import { resolveVercelAuth } from "./vercelAuth.js";

/**
 * The installed `@vercel/sandbox` SDK's `Sandbox.create()` params (`image`,
 * `source`, `resources`, `ports`, `timeout`, `networkPolicy`, `region`,
 * `persistent`, …), without the ones `vercel()` sets itself: `env` (its own
 * `env` option, merged with the resolved env) and the auth params (`token`,
 * `teamId`, `projectId`, which `vercel()` also reads from the environment).
 */
export type VercelCreateOptions =
  NonNullable<Parameters<(typeof Sandbox)["create"]>[0]> extends infer Params
    ? Params extends unknown
      ? Omit<Params, "env" | "token" | "teamId" | "projectId">
      : never
    : never;

/**
 * Options for creating a Vercel sandbox provider.
 *
 * Every `Sandbox.create()` param of the installed `@vercel/sandbox` passes
 * through as is (see {@link VercelCreateOptions}), so the options follow the
 * SDK version you install. Omit `image` to get Vercel's default image,
 * `vercel/sandbox/universal`, which ships coding agent CLIs such as `claude`;
 * other images may ship none, so install your agent's CLI in an
 * `onSandboxReady` hook. `persistent` defaults to `false`: Vercel snapshots a
 * persistent sandbox each time it stops, and Sandcastle makes one sandbox per
 * run.
 */
export type VercelOptions = VercelCreateOptions & {
  /**
   * Vercel access token.
   *
   * Falls back to the `VERCEL_TOKEN` environment variable. A token needs a
   * team and project id too (`teamId`/`VERCEL_TEAM_ID`,
   * `projectId`/`VERCEL_PROJECT_ID`). With no token at all, the SDK's OIDC
   * auth applies, which reads `VERCEL_OIDC_TOKEN`.
   */
  readonly token?: string;

  /**
   * Vercel team ID to associate sandbox operations with.
   * Falls back to the `VERCEL_TEAM_ID` environment variable when a token is used.
   */
  readonly teamId?: string;

  /**
   * Vercel project ID to associate sandbox operations with.
   * Falls back to the `VERCEL_PROJECT_ID` environment variable when a token is used.
   */
  readonly projectId?: string;

  /** Environment variables injected by this provider. Merged at launch time with env resolver and agent provider env. */
  readonly env?: Record<string, string>;

  /**
   * Maximum number of characters of streamed `exec` output retained per stream
   * (stdout and stderr) when an `onLine` callback is supplied (default: 64KiB).
   *
   * Output is delivered live to `onLine` regardless; this only bounds the tail
   * returned in `ExecResult`, preventing a long-running agent's output from
   * overflowing V8's max string length and crashing the run.
   */
  readonly maxOutputTailChars?: number;
};

/**
 * Options `vercel()` used to take that duplicate an SDK param, rejected at
 * construction so a call that bypasses the types fails loudly instead of
 * sending a key the SDK ignores.
 */
const VERCEL_REMOVED: readonly OwnedConfigKey[] = [
  {
    path: ["template"],
    use: "`image` (`runtime` on `@vercel/sandbox` 4.x and earlier)",
  },
  { path: ["timeoutMs"], use: "`timeout`" },
];

/** Throws when an option in `VERCEL_REMOVED` is set, naming its SDK param. */
export const assertNoRemovedVercelOptions = (
  options: VercelOptions | undefined,
): void => {
  assertNoOwnedOptions("vercel", options, VERCEL_REMOVED);
};

/** The `Sandbox.create` params: SDK pass-through options, env and auth. */
export const toCreateParams = (
  options: VercelOptions | undefined,
  env: Record<string, string>,
): NonNullable<Parameters<(typeof Sandbox)["create"]>[0]> => {
  const {
    token: _token,
    teamId: _teamId,
    projectId: _projectId,
    env: _env,
    maxOutputTailChars: _maxOutputTailChars,
    ...sdkOptions
  } = options ?? {};
  return {
    ...sdkOptions,
    // Vercel defaults to persistent, which snapshots the sandbox on stop().
    persistent: sdkOptions.persistent ?? false,
    env,
    ...resolveVercelAuth(options),
  };
};
