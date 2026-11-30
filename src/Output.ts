import type { StandardSchemaV1 } from "@standard-schema/spec";

// ---------------------------------------------------------------------------
// Output definition types (branded values for run() overload discrimination)
// ---------------------------------------------------------------------------

/**
 * What `Output.object()` returns.
 *
 * @see {@link https://www.aihero.dev/sandcastle/structured-output-api#outputobjectdefinition}
 */
export interface OutputObjectDefinition<T> {
  readonly _tag: "object";
  readonly tag: string;
  readonly schema: StandardSchemaV1<unknown, T>;
  /** How many times to retry a failed extraction after the first attempt, `0` by default. */
  readonly maxRetries?: number;
}

/**
 * What `Output.string()` returns.
 *
 * @see {@link https://www.aihero.dev/sandcastle/structured-output-api#outputstringdefinition}
 */
export interface OutputStringDefinition {
  readonly _tag: "string";
  readonly tag: string;
  /** How many times to retry a failed extraction after the first attempt, `0` by default. */
  readonly maxRetries?: number;
}

/**
 * Either kind of output definition, as the `output` option of `run()` takes it.
 *
 * @see {@link https://www.aihero.dev/sandcastle/structured-output-api#outputdefinition}
 */
export type OutputDefinition =
  | OutputObjectDefinition<unknown>
  | OutputStringDefinition;

// ---------------------------------------------------------------------------
// Output namespace — public API
// ---------------------------------------------------------------------------

/**
 * Declares the structured output a run extracts from the agent's stdout.
 *
 * @see {@link https://www.aihero.dev/sandcastle/structured-output-api#output}
 */
export const Output = {
  /** Declare structured output parsed as JSON from an XML tag in the agent's stdout and validated against a schema. */
  object: <Schema extends StandardSchemaV1>(opts: {
    tag: string;
    schema: Schema;
    maxRetries?: number;
  }): OutputObjectDefinition<StandardSchemaV1.InferOutput<Schema>> => ({
    _tag: "object",
    tag: opts.tag,
    schema: opts.schema,
    maxRetries: opts.maxRetries,
  }),

  /** Declare structured output read as trimmed text from an XML tag in the agent's stdout. */
  string: (opts: {
    tag: string;
    maxRetries?: number;
  }): OutputStringDefinition => ({
    _tag: "string",
    tag: opts.tag,
    maxRetries: opts.maxRetries,
  }),
} as const;

// ---------------------------------------------------------------------------
// StructuredOutputError
// ---------------------------------------------------------------------------

export interface StructuredOutputErrorOptions {
  readonly tag: string;
  readonly rawMatched: string | undefined;
  readonly cause?: unknown;
  readonly commits: { sha: string }[];
  readonly branch: string;
  readonly preservedWorktreePath?: string;
  readonly sessionId?: string;
  readonly sessionFilePath?: string;
}

/**
 * Thrown by `run()` when structured output extraction or validation fails.
 *
 * @see {@link https://www.aihero.dev/sandcastle/structured-output-api#structuredoutputerror}
 */
export class StructuredOutputError extends Error {
  readonly tag: string;
  readonly rawMatched: string | undefined;
  override readonly cause: unknown;
  readonly commits: { sha: string }[];
  readonly branch: string;
  readonly preservedWorktreePath?: string;
  /** Session ID of the iteration that produced the bad output, when available. */
  readonly sessionId?: string;
  /** Host path to the captured session JSONL, when the session was captured. */
  readonly sessionFilePath?: string;

  constructor(message: string, options: StructuredOutputErrorOptions) {
    super(message);
    this.name = "StructuredOutputError";
    this.tag = options.tag;
    this.rawMatched = options.rawMatched;
    this.cause = options.cause;
    this.commits = options.commits;
    this.branch = options.branch;
    this.preservedWorktreePath = options.preservedWorktreePath;
    this.sessionId = options.sessionId;
    this.sessionFilePath = options.sessionFilePath;
  }
}
