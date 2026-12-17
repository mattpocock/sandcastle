import { Duration, Effect } from "effect";

/**
 * Wrap an effect with a timeout that fails with a specific error on expiry.
 * Uses `Effect.timeoutFail` under the hood.
 */
export const withTimeout =
  <E>(timeoutMs: number, onTimeout: () => E) =>
  <A, E2, R>(effect: Effect.Effect<A, E2, R>): Effect.Effect<A, E | E2, R> =>
    effect.pipe(
      Effect.timeoutFail({
        duration: Duration.millis(timeoutMs),
        onTimeout,
      }),
    );
