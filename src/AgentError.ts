import { AgentError as AgentErrorImpl } from "./errors.js";
import type { RunResult } from "./run.js";

// Re-declares the public shape of the internal `Data.TaggedError` as a plain
// `Error` subclass, so Effect's types stay out of the published `.d.ts` files.
/**
 * The agent failed: it exited non-zero, or its stream reported an error.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#agenterror}
 */
export interface AgentError extends Error {
  readonly _tag: "AgentError";
  readonly message: string;
  /** Host path to the worktree, when Sandcastle kept it after the failure. */
  readonly preservedWorktreePath?: string;
  /** The commits the run made before the agent failed; absent when Sandcastle couldn't read them. */
  readonly commits?: RunResult["commits"];
  /** The id of the failed iteration's agent session, set when Sandcastle captured it to the host. Pass it to `run()` as `resumeSession`. */
  readonly sessionId?: string;
  /** The host path of that captured session file, set with `sessionId`. */
  readonly sessionFilePath?: string;
}

interface AgentErrorConstructor {
  new (args: {
    readonly message: string;
    readonly preservedWorktreePath?: string;
    readonly commits?: RunResult["commits"];
    readonly sessionId?: string;
    readonly sessionFilePath?: string;
  }): AgentError;
  readonly prototype: AgentError;
}

/**
 * The agent failed: it exited non-zero, or its stream reported an error.
 *
 * @see {@link https://www.aihero.dev/sandcastle/errors#agenterror}
 */
export const AgentError: AgentErrorConstructor = AgentErrorImpl;
