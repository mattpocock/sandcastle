# Structured output API

The exports for asking `run()` for structured output, and the error it raises when the output is bad. [Structured output](./sessions-and-structured-output.md#structured-output) teaches when to ask for it.

## `Output`

```ts
// #region imports
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type {
  OutputObjectDefinition,
  OutputStringDefinition,
} from "@ai-hero/sandcastle";
// #endregion

declare const Output: {
  readonly object: <Schema extends StandardSchemaV1>(opts: {
    tag: string;
    schema: Schema;
    maxRetries?: number;
  }) => OutputObjectDefinition<StandardSchemaV1.InferOutput<Schema>>;
  readonly string: (opts: {
    tag: string;
    maxRetries?: number;
  }) => OutputStringDefinition;
};

// #region check
import type { Output as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<typeof Output, typeof Source> = true;
// #endregion
```

Builds the value of `run()`'s `output` option.

- `Output.object({ tag, schema, maxRetries? })` returns an [`OutputObjectDefinition`](#outputobjectdefinition). The run parses the text inside the last `<tag>` as JSON, unwrapping a Markdown code fence, and validates it against `schema`, the output schema (any [Standard Schema](https://standardschema.dev)). `result.output` is then typed as the schema's output.
- `Output.string({ tag, maxRetries? })` returns an [`OutputStringDefinition`](#outputstringdefinition). The run returns the text inside the last `<tag>`, trimmed, as `result.output`. It parses no JSON and validates nothing.
- The run reads the agent's whole reply, so the tag can span several assistant messages. When an agent, such as Claude Code, repeats its last message as its final result, the repeat is skipped.
- `maxRetries` is how many times to retry after a failed extraction, on top of the first attempt. It defaults to `0`. [Structured output](./sessions-and-structured-output.md#structured-output) says how a retry works.

`Output` raises no errors itself. The run fails before any sandbox starts when:

- `maxIterations` is not `1`;
- `maxRetries` is negative or not an integer;
- `maxRetries` is above `0` and the agent provider has no session storage;
- the resolved prompt doesn't contain `<tag>`.

When extraction or validation fails and no retries are left, the run throws a [`StructuredOutputError`](#structuredoutputerror).

Learn: [Structured output](./sessions-and-structured-output.md#structured-output).

## `OutputDefinition`

```ts
// #region imports
import type {
  OutputObjectDefinition,
  OutputStringDefinition,
} from "@ai-hero/sandcastle";
// #endregion

type OutputDefinition =
  | OutputObjectDefinition<unknown>
  | OutputStringDefinition;

// #region check
import type { OutputDefinition as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<OutputDefinition, Source> = true;
// #endregion
```

Any value [`Output`](#output) builds: the type of `run()`'s `output` option.

Learn: [Structured output](./sessions-and-structured-output.md#structured-output).

## `OutputObjectDefinition`

```ts
// #region imports
import type { StandardSchemaV1 } from "@standard-schema/spec";
// #endregion

interface OutputObjectDefinition<T> {
  readonly _tag: "object";
  readonly tag: string;
  readonly schema: StandardSchemaV1<unknown, T>;
  readonly maxRetries?: number;
}

// #region check
import type { OutputObjectDefinition as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<
  OutputObjectDefinition<{ score: number }>,
  Source<{ score: number }>
> = true;
// #endregion
```

What `Output.object()` returns. `T` is the schema's output type, which becomes the type of `result.output`. `tag`, `schema` and `maxRetries` are the values passed to [`Output`](#output). `_tag` tells it apart from an [`OutputStringDefinition`](#outputstringdefinition).

Learn: [Structured output](./sessions-and-structured-output.md#structured-output).

## `OutputStringDefinition`

```ts
interface OutputStringDefinition {
  readonly _tag: "string";
  readonly tag: string;
  readonly maxRetries?: number;
}

// #region check
import type { OutputStringDefinition as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<OutputStringDefinition, Source> = true;
// #endregion
```

What `Output.string()` returns. `tag` and `maxRetries` are the values passed to [`Output`](#output). `_tag` tells it apart from an [`OutputObjectDefinition`](#outputobjectdefinition).

Learn: [Structured output](./sessions-and-structured-output.md#structured-output).

## `StructuredOutputError`

```ts
declare class StructuredOutputError extends Error {
  readonly tag: string;
  readonly rawMatched: string | undefined;
  override readonly cause: unknown;
  readonly commits: { sha: string }[];
  readonly branch: string;
  readonly preservedWorktreePath?: string;
  readonly sessionId?: string;
  readonly sessionFilePath?: string;
}

// #region check
import type { StructuredOutputError as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<StructuredOutputError, Source> = true;
// #endregion
```

The error `run()` throws when it can't extract structured output and no retries are left. It is a class, so `error instanceof StructuredOutputError` matches it. Its `name` is `"StructuredOutputError"`.

- `tag`: the tag the run looked for.
- `rawMatched`: the text found inside the tag, or `undefined` when the tag was missing.
- `cause`: the `JSON.parse` error, or the schema's validation issues.
- `commits` and `branch`: the run's commits and the branch they are on. The commits stay: the error doesn't undo the run.
- `preservedWorktreePath`: the worktree Sandcastle kept, when it kept one.
- `sessionId`: the agent session that produced the output, when the agent provider captured one. Pass it as `resumeSession` to ask the agent again.
- `sessionFilePath`: the host path of that session's file, when it was captured.

Learn: [Structured output](./sessions-and-structured-output.md#structured-output).
