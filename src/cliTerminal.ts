/**
 * What the CLI prints, through @clack/prompts: a status line, plain text,
 * and a spinner around an effect.
 */
import * as clack from "@clack/prompts";
import { Effect } from "effect";
import { styleText } from "node:util";

/** How a status line is marked. */
export type Severity = "info" | "success" | "warn" | "error";

const severityToClack: Record<Severity, (message: string) => void> = {
  info: clack.log.info,
  success: clack.log.success,
  warn: clack.log.warning,
  error: clack.log.error,
};

/** Prints `message` in bold, marked by `severity`. */
export const status = (
  message: string,
  severity: Severity,
): Effect.Effect<void> =>
  Effect.sync(() => {
    severityToClack[severity](styleText("bold", message));
  });

/** Prints `message` as is. */
export const text = (message: string): Effect.Effect<void> =>
  Effect.sync(() => {
    clack.log.message(message);
  });

/** Runs `effect` under a spinner showing `message`, marked "(failed)" if it fails. */
export const spinner = <A, E, R>(
  message: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const s = clack.spinner();
      s.start(message);
      return s;
    }),
    () => effect,
    (s, exit) =>
      Effect.sync(() => {
        s.stop(exit._tag === "Success" ? message : `${message} (failed)`);
      }),
  );
