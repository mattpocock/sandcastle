// The reviewed exceptions to the lint ratchet. Everything not named here is
// either clean or debt in scripts/lint-baseline.json. Changing this file
// widens the straitjacket, so it needs a reason a reviewer agrees with.

export interface Exemption {
  readonly files: readonly string[];
  readonly rules: readonly string[];
  readonly why: string;
}

/** Effect is run only here. Mirrors the first override in .oxlintrc.json. */
export const ENTRY_POINTS: readonly string[] = [
  // The public promise API (createSandbox, the handle), its testing fake,
  // which wraps Node child processes, and the CLI.
  "src/*.ts",
  // The provider factories, which wrap vendor SDKs' promise APIs.
  "src/sandboxes/*.ts",
];

/** Mirrors the second override in .oxlintrc.json. */
export const TEST_FILES: readonly string[] = [
  "**/*.test.ts",
  "tests/**/*.ts",
  "src/testSetup.ts",
];

/** Mirrors the third override in .oxlintrc.json: one-shot tooling scripts. */
export const TOOLING_SCRIPTS: readonly string[] = [
  "scripts/**",
  ".sandcastle/**",
];

/** Mirrors the fourth override in .oxlintrc.json: the package source. */
export const SOURCE_FILES: readonly string[] = ["src/**"];

/** Mirrors the fifth override in .oxlintrc.json: the init templates. */
export const TEMPLATE_FILES: readonly string[] = ["src/templates/**"];

/**
 * The end-to-end tests: the only place a new test may go. Mirrors the `e2e`
 * project in vitest.config.ts. A test file anywhere else, outside
 * TOOLING_TESTS, counts as `ratchet/test-outside-tests` in
 * scripts/test-baseline.json.
 */
export const E2E_TESTS: readonly string[] = ["tests/**/*.test.ts"];

/**
 * The local tests: end-to-end tests that need real Docker and Podman, so they
 * stay out of `npm test` and CI. Inside E2E_TESTS (same rules, same public-API
 * boundary), but the `e2e` project excludes them; vitest.local.config.ts runs
 * them (`npm run test:local`), before a release. See docs/agents/releasing.md.
 */
export const LOCAL_TESTS: readonly string[] = ["tests/local/**/*.test.ts"];

/**
 * Tests of the repo's own tooling, not of the package. Mirrors the `tooling`
 * project in vitest.config.ts; out of scope for the move to tests/.
 */
export const TOOLING_TESTS: readonly string[] = [
  "scripts/**/*.test.ts",
  ".sandcastle/**/*.test.ts",
];

/**
 * Effect diagnostics that do not apply where they are reported. The language
 * service has no per-file config, so these live here. `"*"` exempts every
 * Effect diagnostic.
 */
export const EFFECT_EXEMPTIONS: readonly Exemption[] = [
  {
    files: ENTRY_POINTS,
    rules: ["asyncFunction", "strictEffectProvide"],
    why: "the public API is promise-based and provides the layers",
  },
  {
    files: TEST_FILES,
    rules: [
      "asyncFunction",
      "strictEffectProvide",
      "nodeBuiltinImport",
      "newPromise",
      "preferSchemaOverJson",
      "processEnv",
      "processEnvInEffect",
      "globalConsole",
      "globalConsoleInEffect",
      "globalDate",
      "globalDateInEffect",
      "globalRandom",
      "globalRandomInEffect",
      "globalTimers",
      "globalTimersInEffect",
    ],
    why: "vitest tests are async functions that set up the world directly",
  },
  {
    files: ["src/templates/**/*"],
    rules: ["*"],
    why: "templates are scripts users scaffold and run, and they do not use Effect",
  },
  {
    files: ["src/sandboxes/**/*"],
    rules: ["newPromise"],
    why: "sandbox providers wrap Node child processes and SDK callbacks in promises",
  },
];

/**
 * Inline directives that are allowed. Any other disable, enable, ts-ignore,
 * ts-expect-error or effect-diagnostics comment counts as
 * `ratchet/disable-comment`.
 */
export const ALLOWED_DIRECTIVES: readonly Exemption[] = [
  {
    files: TEST_FILES,
    rules: ["@ts-expect-error"],
    why: "type-level tests assert that an option is rejected",
  },
  {
    files: ["src/native/bwrapPreflight.ts"],
    rules: ["oxlint-disable"],
    why: "bwrap() must throw NativeSandboxUnavailableError at construction (#1272), and construction is synchronous, so its Bubblewrap probe is spawnSync and its os-release read is readFileSync. One file-level node/no-sync disable, nothing else.",
  },
  {
    files: ["src/native/seatbeltPreflight.ts"],
    rules: ["oxlint-disable"],
    why: "seatbelt() must throw NativeSandboxUnavailableError at construction (#1272), and construction is synchronous, so its sandbox-exec probe is spawnSync and its sandbox-exec check is existsSync. One file-level node/no-sync disable, nothing else.",
  },
];
