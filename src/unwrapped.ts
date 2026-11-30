import type { Effect } from "effect";
import { Cause, Runtime } from "effect";

/**
 * `Effect.runPromise` rejects with a `FiberFailure` that wraps the real error,
 * so a caller's `err instanceof CwdError` would be false. This takes the
 * error back out: the typed failure, else the defect, else the interruption.
 * Any other error is thrown as is.
 */
const rethrowUnwrapped = (error: unknown): never => {
  throw Runtime.isFiberFailure(error)
    ? Cause.squash(error[Runtime.FiberFailureCauseId])
    : error;
};

/**
 * Wraps `Effect.runPromise` for the public API, so a call rejects with
 * Sandcastle's own error rather than Effect's `FiberFailure`. Each entry
 * point runs its Effects with `unwrapping(Effect.runPromise)`.
 */
export const unwrapping =
  (runPromise: typeof Effect.runPromise): typeof Effect.runPromise =>
  (effect, options) =>
    runPromise(effect, options).catch(rethrowUnwrapped);
