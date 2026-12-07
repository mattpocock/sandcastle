import { NativeSandboxUnavailableError as NativeSandboxUnavailableErrorImpl } from "./errors.js";

// Re-declares the public shape of the internal `Data.TaggedError` as a plain
// `Error` subclass, so Effect's types stay out of the published `.d.ts` files.
/**
 * A native sandbox provider can't run on this host.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#nativesandboxunavailableerror}
 */
export interface NativeSandboxUnavailableError extends Error {
  readonly _tag: "NativeSandboxUnavailableError";
  readonly message: string;
  /** A shell command that fixes the host, when there is one (e.g. an install command). */
  readonly fixCommand?: string;
}

interface NativeSandboxUnavailableErrorConstructor {
  new (args: {
    readonly message: string;
    readonly fixCommand?: string;
  }): NativeSandboxUnavailableError;
  readonly prototype: NativeSandboxUnavailableError;
}

/**
 * A native sandbox provider can't run on this host.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#nativesandboxunavailableerror}
 */
export const NativeSandboxUnavailableError: NativeSandboxUnavailableErrorConstructor =
  NativeSandboxUnavailableErrorImpl;
