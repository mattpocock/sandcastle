import { Data } from "effect";

/** `sandcastle init` could not finish: a bad flag, a cancelled prompt, a failed write. */
export class InitError extends Data.TaggedError("InitError")<{
  readonly message: string;
}> {}
