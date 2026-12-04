import { Effect } from "effect";
import { Display } from "./Display.js";
import { PromptError } from "./errors.js";
import { SHELL_BLOCK_MARKER } from "./PromptPreprocessor.js";

const SHELL_BLOCK_PATTERN = /!`(?<command>[^`]+)`/gu;

/**
 * A map of named values used for prompt argument substitution.
 * Each key corresponds to a `{{KEY}}` placeholder in the prompt; the value
 * replaces it before the prompt is passed to the agent.
 */
export type PromptArgs = Record<string, string | number | boolean>;

/**
 * Prompt argument keys that Sandcastle injects automatically.
 * These cannot be overridden via `promptArgs`.
 */
export const BUILT_IN_PROMPT_ARG_KEYS = [
  "SOURCE_BRANCH",
  "TARGET_BRANCH",
] as const;

const PLACEHOLDER_PATTERN = /\{\{\s*(?<key>[A-Za-z_][A-Za-z0-9_]*)\s*\}\}/gu;

/**
 * The key of every `{{KEY}}` placeholder in `text`, in order, repeats
 * included. The `key` group is required, so the `?? ""` never applies.
 */
const placeholderKeys = (text: string): string[] =>
  [...text.matchAll(PLACEHOLDER_PATTERN)].map((m) => m.groups?.["key"] ?? "");

/**
 * Validates that the user has not provided any built-in prompt argument keys.
 * Fails with a PromptError if any built-in key is found in `args`.
 */
/**
 * Fails if the user passed any `promptArgs` alongside an inline prompt.
 * Inline prompts are delivered to the agent verbatim, so `promptArgs` would
 * silently do nothing. An empty object is treated as absent.
 */
export const validateNoArgsWithInlinePrompt = (
  args: PromptArgs,
): Effect.Effect<void, PromptError> => {
  if (Object.keys(args).length === 0) {
    return Effect.void;
  }
  return Effect.fail(
    new PromptError({
      message:
        'promptArgs is only supported with promptFile. Inline prompts (prompt: "...") are passed to the agent as-is — interpolate values directly in JavaScript, or switch to promptFile to use {{KEY}} substitution.',
    }),
  );
};

export const validateNoBuiltInArgOverride = (
  args: PromptArgs,
): Effect.Effect<void, PromptError> => {
  for (const key of BUILT_IN_PROMPT_ARG_KEYS) {
    if (Object.hasOwn(args, key)) {
      return Effect.fail(
        new PromptError({
          message: `"${key}" is a built-in prompt argument and cannot be overridden via promptArgs`,
        }),
      );
    }
  }
  return Effect.void;
};

/**
 * Scans a prompt for `{{KEY}}` placeholders and returns the keys that are
 * missing from `providedArgs`, excluding built-in keys.
 */
export const findMissingPromptArgKeys = (
  prompt: string,
  providedArgs: PromptArgs,
): string[] => {
  const builtInSet = new Set<string>(BUILT_IN_PROMPT_ARG_KEYS);
  const seen = new Set<string>();
  const missing: string[] = [];

  for (const key of placeholderKeys(prompt)) {
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (builtInSet.has(key)) {
      continue;
    }
    if (
      Object.hasOwn(providedArgs, key) &&
      providedArgs[key] !== null &&
      providedArgs[key] !== undefined
    ) {
      continue;
    }
    missing.push(key);
  }

  return missing;
};

const HTML_COMMENT_PATTERN = /<!--[\s\S]*?(?:-->|$)/gu;

const markShellBlocks = (prompt: string): string => {
  const commentRanges = [...prompt.matchAll(HTML_COMMENT_PATTERN)].map(
    (m) => [m.index, m.index + m[0].length] as const,
  );
  return prompt.replaceAll(SHELL_BLOCK_PATTERN, (block, command, offset) =>
    commentRanges.some(([start, end]) => offset >= start && offset < end)
      ? block
      : `!${SHELL_BLOCK_MARKER}\`${command}\``,
  );
};

/** Strips shell-block markers from string arg values so they can't be forged. */
const sanitizeArgs = (args: PromptArgs): PromptArgs =>
  Object.fromEntries(
    Object.entries(args).map(([key, value]) => [
      key,
      typeof value === "string"
        ? value.replaceAll(SHELL_BLOCK_MARKER, "")
        : value,
    ]),
  );

/**
 * Check for missing keys (placeholder in prompt but no matching arg, or
 * a present-but-nullish value supplied by an untyped caller — e.g. an
 * orchestrator building args from JSON.parse).
 */
const checkReferencedArgs = (
  referencedKeys: ReadonlySet<string>,
  args: PromptArgs,
): Effect.Effect<void, PromptError> =>
  Effect.gen(function* () {
    for (const key of referencedKeys) {
      if (!Object.hasOwn(args, key)) {
        return yield* new PromptError({
          message: `Prompt argument "{{${key}}}" has no matching value in promptArgs`,
        });
      }
      const value = args[key];
      if (value === null || value === undefined) {
        return yield* new PromptError({
          message: `Prompt argument "{{${key}}}" has value ${value === null ? "null" : "undefined"} in promptArgs`,
        });
      }
    }
  });

/**
 * Warn about unused keys (arg provided but no matching placeholder).
 * Skip keys listed in silentKeys (e.g. built-in args).
 */
const warnUnusedArgs = (
  args: PromptArgs,
  referencedKeys: ReadonlySet<string>,
  silentKeys: ReadonlySet<string> | undefined,
): Effect.Effect<void, never, Display> =>
  Effect.gen(function* () {
    const display = yield* Display;
    for (const key of Object.keys(args)) {
      if (!referencedKeys.has(key) && silentKeys?.has(key) !== true) {
        yield* display.status(
          `Prompt argument "${key}" was provided but not referenced in the prompt`,
          "warn",
        );
      }
    }
  });

/** Single-quotes a value for safe use as a single argument in a POSIX shell expression. */
const shellQuote = (value: string | number | boolean): string =>
  `'${String(value).replaceAll("'", String.raw`'\''`)}'`;

export const substitutePromptArgs = (
  prompt: string,
  args: PromptArgs,
  silentKeys?: ReadonlySet<string>,
): Effect.Effect<string, PromptError, Display> => {
  // Mark shell blocks written in the raw template so the preprocessor can
  // distinguish them from `!`...`` patterns that arrive via arg substitution.
  // Shell blocks inside HTML comments stay unmarked, so commented-out examples
  // never run. Comment ranges come from the raw template, so an arg value
  // can't open or close one. Strip any markers already present in raw input
  // so they can't be forged.
  const markedPrompt = markShellBlocks(
    prompt.replaceAll(SHELL_BLOCK_MARKER, ""),
  );
  const sanitizedArgs = sanitizeArgs(args);
  const keys = placeholderKeys(markedPrompt);

  if (keys.length === 0 && Object.keys(sanitizedArgs).length === 0) {
    return Effect.succeed(markedPrompt);
  }

  return Effect.gen(function* () {
    // Collect all keys referenced in the prompt
    const referencedKeys = new Set(keys);
    yield* checkReferencedArgs(referencedKeys, sanitizedArgs);
    yield* warnUnusedArgs(sanitizedArgs, referencedKeys, silentKeys);

    const shellBlockRanges = [
      ...markedPrompt.matchAll(
        new RegExp(`!${SHELL_BLOCK_MARKER}\`([^\`]+)\``, "gu"),
      ),
    ].map((m) => [m.index, m.index + m[0].length] as const);

    // Replace all placeholders with their values
    // Values that fall inside a shell expression block are shell-quoted.
    // Every key was checked above to have a non-null value.
    return markedPrompt.replaceAll(
      PLACEHOLDER_PATTERN,
      (_match, key: string, offset: number) => {
        const raw = String(sanitizedArgs[key]);
        const inShellBlock = shellBlockRanges.some(
          ([start, end]) => offset >= start && offset < end,
        );
        return inShellBlock ? shellQuote(raw) : raw;
      },
    );
  });
};
