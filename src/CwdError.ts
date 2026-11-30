import { CwdError as CwdErrorImpl } from "./resolveCwd.js";

// Re-declares the public shape of the internal `Data.TaggedError` as a plain
// `Error` subclass, so Effect's types stay out of the published `.d.ts` files.
/**
 * The `cwd` option names a path that doesn't exist, or isn't a directory.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#cwderror}
 */
export interface CwdError extends Error {
  readonly _tag: "CwdError";
  readonly message: string;
  readonly cwd: string;
}

interface CwdErrorConstructor {
  new (args: { readonly message: string; readonly cwd: string }): CwdError;
  readonly prototype: CwdError;
}

/**
 * The `cwd` option names a path that doesn't exist, or isn't a directory.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#cwderror}
 */
export const CwdError: CwdErrorConstructor = CwdErrorImpl;
