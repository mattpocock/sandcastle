/**
 * A configuration key that duplicates one of the provider's options, or that
 * the provider sets itself. Every setting has one home, so the option is the
 * only way to set it.
 */
export interface OwnedConfigKey {
  /** The key's path in the configuration, e.g. `["permissions", "defaultMode"]`. */
  readonly path: readonly string[];
  /** Where to set it instead, e.g. "`claudeCode(model)`" or "the `effort` option". */
  readonly use: string;
}

const isTable = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value at `path`, or undefined when any step of it is missing. */
const valueAt = (table: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      isTable(value) && Object.hasOwn(value, key) ? value[key] : undefined,
    table,
  );

/** The first owned key `table` sets; a key set to `undefined` counts as unset. */
const findOwned = (
  table: unknown,
  owned: readonly OwnedConfigKey[],
): OwnedConfigKey | undefined =>
  owned.find(({ path }) => valueAt(table, path) !== undefined);

const ownedKeyError = (provider: string, key: string, use: string): Error =>
  new Error(
    `${provider}(): remove \`${key}\` and use ${use} instead: that option covers it, and each setting has one home.`,
  );

/**
 * Throws when `config` sets a key the provider owns: the types already omit
 * them, so this catches configuration that bypassed the types (built as
 * `any`, or read from a file). A key set to `undefined` counts as unset.
 */
export const assertNoOwnedConfigKeys = (
  provider: string,
  config: unknown,
  owned: readonly OwnedConfigKey[],
): void => {
  const found = findOwned(config, owned);
  if (found !== undefined) {
    throw ownedKeyError(provider, `config.${found.path.join(".")}`, found.use);
  }
};

/**
 * The same check for a sandbox provider's options, whose SDK pass-through
 * omits the keys the provider sets itself. Each path starts at the options
 * object, e.g. `["create", "env"]`.
 */
export const assertNoOwnedOptions = (
  provider: string,
  options: unknown,
  owned: readonly OwnedConfigKey[],
): void => {
  const found = findOwned(options, owned);
  if (found !== undefined) {
    throw ownedKeyError(provider, found.path.join("."), found.use);
  }
};
