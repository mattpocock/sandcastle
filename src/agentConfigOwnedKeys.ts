/**
 * A configuration key that duplicates one of the agent provider's options.
 * Every setting has one home, so the option is the only way to set it.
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
  const found = owned.find(({ path }) => valueAt(config, path) !== undefined);
  if (found !== undefined) {
    throw new Error(
      `${provider}(): remove \`config.${found.path.join(".")}\` and use ${found.use} instead: that option covers it, and each setting has one home.`,
    );
  }
};
