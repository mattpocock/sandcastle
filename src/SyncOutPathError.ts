import { SyncOutPathError as SyncOutPathErrorImpl } from "./errors.js";

// Re-declares the public shape of the internal `Data.TaggedError` as a plain
// `Error` subclass, so Effect's types stay out of the published `.d.ts` files.
/**
 * Sandcastle refused to bring a file back from an isolated sandbox, because its path would land outside the host worktree.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#syncoutpatherror}
 */
export interface SyncOutPathError extends Error {
  readonly _tag: "SyncOutPathError";
  readonly message: string;
  /** The offending path, as the sandbox reported it. */
  readonly path: string;
}

interface SyncOutPathErrorConstructor {
  new (args: {
    readonly message: string;
    readonly path: string;
  }): SyncOutPathError;
  readonly prototype: SyncOutPathError;
}

/**
 * Sandcastle refused to bring a file back from an isolated sandbox, because its path would land outside the host worktree.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#syncoutpatherror}
 */
export const SyncOutPathError: SyncOutPathErrorConstructor =
  SyncOutPathErrorImpl;
