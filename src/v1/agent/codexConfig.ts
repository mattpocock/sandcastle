import type { OwnedConfigKey } from "./agentConfigOwnedKeys.js";
import { assertNoOwnedConfigKeys } from "./agentConfigOwnedKeys.js";
import type { CodexConfigToml } from "../../generated/codexConfig.js";

/**
 * The top-level Codex config keys Sandcastle sets itself, and the option that
 * sets each: the model, through `codex(model)`; `model_reasoning_effort`,
 * through `effort`; `approvals_reviewer`, through `approvalsReviewer`; and the
 * approval and sandbox policy, which follow from it.
 */
const CODEX_OWNED_KEYS = {
  model: "`codex(model)`",
  model_reasoning_effort: "the `effort` option",
  approval_policy: "the `approvalsReviewer` option",
  sandbox_mode: "the `approvalsReviewer` option",
  approvals_reviewer: "the `approvalsReviewer` option",
} as const satisfies Partial<Record<keyof CodexConfigToml, string>>;

type CodexOwnedConfigKey = keyof typeof CODEX_OWNED_KEYS;

const CODEX_OWNED: readonly OwnedConfigKey[] = Object.entries(
  CODEX_OWNED_KEYS,
).map(([key, use]) => ({ path: [key], use }));

/**
 * Codex configuration: any key of Codex's `config.toml`, as a nested object.
 * Generated from the `config-schema.json` of a pinned `openai/codex` release
 * (the CLI version is in the agent providers docs and in
 * `src/generated/codexConfig.ts`). Strict like its schema, so an unknown key
 * is a type error. Omits the keys Sandcastle sets itself: `model`,
 * `model_reasoning_effort`, `approval_policy`, `sandbox_mode` and
 * `approvals_reviewer`.
 */
export type CodexConfig = Omit<CodexConfigToml, CodexOwnedConfigKey>;

/** Throws when `config` sets a key Sandcastle sets itself. */
export const assertNoOwnedCodexKeys = (
  config: CodexConfig | undefined,
): void => {
  assertNoOwnedConfigKeys("codex", config, CODEX_OWNED);
};

type Table = Readonly<Record<string, unknown>>;

const BARE_KEY = /^[A-Za-z0-9_-]+$/u;

const isTable = (value: unknown): value is Table =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A table's entries, minus those set to `undefined`. */
const entriesOf = (table: Table): [string, unknown][] =>
  Object.entries(table).filter(([, value]) => value !== undefined);

/** A TOML basic string. JSON escapes everything TOML needs but DEL. */
const tomlString = (s: string): string =>
  JSON.stringify(s).replaceAll("\u007F", String.raw`\u007f`);

const tomlKey = (key: string): string =>
  BARE_KEY.test(key) ? key : tomlString(key);

const tomlNumber = (n: number): string => {
  if (Number.isNaN(n)) return "nan";
  if (n === Infinity) return "inf";
  if (n === -Infinity) return "-inf";
  return String(n);
};

/** One value as a TOML literal: tables inline, arrays inline. */
const tomlValue = (value: unknown): string => {
  if (typeof value === "string") return tomlString(value);
  if (typeof value === "number") return tomlNumber(value);
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => tomlValue(item)).join(", ")}]`;
  }
  if (isTable(value)) {
    const pairs = entriesOf(value).map(
      ([key, item]) => `${tomlKey(key)} = ${tomlValue(item)}`,
    );
    return pairs.length === 0 ? "{}" : `{ ${pairs.join(", ")} }`;
  }
  throw new TypeError(
    `Codex config can't hold a value of type ${typeof value}`,
  );
};

/** Whether `key` can't be written bare in a TOML key (`"my.server"`). */
const isNonBareKey = (key: string): boolean => !BARE_KEY.test(key);

/**
 * One override per leaf (a scalar, an array or an empty table). Codex splits
 * an override's key on `.` and reads no quotes in it, so a child whose key
 * isn't a bare TOML key can't be addressed dotted: those children go into one
 * inline table at their parent's path. It comes before the bare siblings'
 * overrides, because a later `-c parent={...}` replaces what earlier
 * overrides set under `parent`, while later dotted overrides merge into it.
 */
const flatten = (table: Table, path: readonly string[]): string[] => {
  const entries = entriesOf(table);
  if (path.length > 0 && entries.length === 0) {
    return [`${path.join(".")}=${tomlValue(table)}`];
  }
  const nonBare = entries.filter(([key]) => isNonBareKey(key));
  if (path.length === 0 && nonBare.length > 0) {
    throw new TypeError("Codex config's top-level keys are bare TOML keys");
  }
  const inline =
    nonBare.length === 0
      ? []
      : [`${path.join(".")}=${tomlValue(Object.fromEntries(nonBare))}`];
  const bare = entries
    .filter(([key]) => !isNonBareKey(key))
    .flatMap(([key, value]) =>
      isTable(value)
        ? flatten(value, [...path, key])
        : [`${[...path, key].join(".")}=${tomlValue(value)}`],
    );
  return [...inline, ...bare];
};

/**
 * The `-c` overrides for a Codex config, unquoted: `dotted.key=<TOML literal>`.
 * Every string is TOML-quoted, so no value reaches Codex's raw-string fallback.
 */
export const codexConfigOverrides = (
  config: CodexConfig | undefined,
): string[] => (config === undefined ? [] : flatten(config, []));
