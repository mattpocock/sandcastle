import { StructuredOutputError } from "./Output.js";
import {
  findLastTagContent,
  unwrapFences,
} from "./v1/agent/structuredOutputTags.js";
import type {
  OutputDefinition,
  OutputObjectDefinition,
  OutputStringDefinition,
} from "./Output.js";

interface ExtractionContext {
  readonly commits: { sha: string }[];
  readonly branch: string;
  readonly preservedWorktreePath?: string;
  readonly sessionId?: string;
  readonly sessionFilePath?: string;
}

/**
 * Extract and validate structured output from the agent's stdout.
 *
 * - Finds the **last** occurrence of `<tag>...</tag>` in stdout.
 * - For `Output.object`: unwraps optional Markdown fences, JSON-parses,
 *   and validates against the Standard Schema.
 * - For `Output.string`: trims whitespace only.
 *
 * Throws `StructuredOutputError` on missing tag, invalid JSON, or schema failure.
 */
export const extractStructuredOutput = async (
  stdout: string,
  definition: OutputDefinition,
  context: ExtractionContext,
): Promise<unknown> => {
  if (definition._tag === "object") {
    return extractObject(stdout, definition, context);
  }
  return extractString(stdout, definition, context);
};

// ---------------------------------------------------------------------------
// Object extraction
// ---------------------------------------------------------------------------

const extractObject = async <T>(
  stdout: string,
  definition: OutputObjectDefinition<T>,
  context: ExtractionContext,
): Promise<T> => {
  const raw = findLastTagContent(stdout, definition.tag);

  if (raw === undefined) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> not found in agent output`,
      { tag: definition.tag, rawMatched: undefined, ...context },
    );
  }

  // Fence-aware unwrap + JSON parse
  const unwrapped = unwrapFences(raw.trim());

  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped);
  } catch (error) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> contains invalid JSON`,
      { tag: definition.tag, rawMatched: raw, cause: error, ...context },
    );
  }

  // Standard Schema validation
  const result = await definition.schema["~standard"].validate(parsed);

  if (result.issues) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> failed schema validation`,
      {
        tag: definition.tag,
        rawMatched: raw,
        cause: result.issues,
        ...context,
      },
    );
  }

  return result.value;
};

// ---------------------------------------------------------------------------
// String extraction
// ---------------------------------------------------------------------------

const extractString = (
  stdout: string,
  definition: OutputStringDefinition,
  context: ExtractionContext,
): string => {
  const raw = findLastTagContent(stdout, definition.tag);

  if (raw === undefined) {
    throw new StructuredOutputError(
      `Structured output tag <${definition.tag}> not found in agent output`,
      { tag: definition.tag, rawMatched: undefined, ...context },
    );
  }

  return raw.trim();
};
