// Re-declares the public shape of the internal `ForkNotSupportedError` in
// `errors.ts`, so Effect's types stay out of the published `.d.ts` files.
/**
 * Thrown when a session fork is asked of an agent provider that can resume a session but not fork one.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#forknotsupportederror}
 */
export interface ForkNotSupportedError extends Error {
  readonly _tag: "ForkNotSupportedError";
  readonly name: "ForkNotSupportedError";
  /** The agent provider's name, e.g. `"copilot"`. */
  readonly agentProvider: string;
}
