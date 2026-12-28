import { Schema } from "effect";

// Wire shapes the host and the supervisor share: how a session ended, its
// usage, and the events its events file holds.

/** How a session ended. */
export const ExitReason = Schema.Literal(
  "completed",
  "closing-tag",
  "failed",
  "idle-timeout",
  "aborted",
  "time-limit",
);

/** Token counts for a session's last model call. */
export const Usage = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadInputTokens: Schema.Number,
  cacheCreationInputTokens: Schema.Number,
});

/** One event of a session's events file (`RecordedEvent`). */
export const RecordedEvent = Schema.Union(
  Schema.Struct({
    type: Schema.Literal("text"),
    text: Schema.String,
    at: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("toolCall"),
    name: Schema.String,
    args: Schema.String,
    at: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("input"),
    text: Schema.String,
    from: Schema.optional(Schema.String),
    interrupt: Schema.Boolean,
    at: Schema.String,
  }),
);
