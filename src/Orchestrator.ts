import { Deferred, Duration, Effect, Fiber, Runtime } from "effect";
import { AgentStreamEmitter } from "./AgentStreamEmitter.js";
import { Display } from "./Display.js";
import { preprocessPrompt } from "./PromptPreprocessor.js";
import {
  AgentError,
  AgentIdleTimeoutError,
  SessionCaptureError,
} from "./errors.js";
import type { SandboxError } from "./errors.js";
import type { SandboxService } from "./SandboxFactory.js";
import { SandboxFactory } from "./SandboxFactory.js";
import { withSandboxLifecycle } from "./SandboxLifecycle.js";
import { withCommits } from "./lifecycleSync.js";
import type { SandboxHooks } from "./SandboxLifecycle.js";
import type {
  AgentProvider,
  IterationUsage,
  LimitStopReason,
  ParsedStreamEvent,
} from "./AgentProvider.js";
import type { Timeouts } from "./run.js";
import { TextDeltaBuffer } from "./TextDeltaBuffer.js";
import { buildContextWindowLines } from "./ContextWindow.js";
import type { ContextWindow } from "./ContextWindow.js";

export type { ParsedStreamEvent, IterationUsage } from "./AgentProvider.js";

/** Why an iteration ended (see IterationResult.stopReason). */
type IterationStopReason = IterationResult["stopReason"];

/** What one agent invocation returns: its output and how it stopped. */
interface AgentInvocation {
  readonly result: string;
  readonly sessionId?: string;
  /** The agent's session id when it isn't a plain file name (see ParsedStreamEvent). */
  readonly unusableSessionId?: string;
  readonly usage?: IterationUsage;
  /** Set when the agent stopped at a limit it was given (see ParsedStreamEvent). */
  readonly limitStop?: LimitStopReason;
}

const IDLE_WARNING_INTERVAL_MS = 60_000;

/**
 * What an `AgentError` says about a non-zero exit. The error the agent
 * reported in its stream comes first: stderr may hold only a warning that has
 * nothing to do with the failure, so it follows, unless it already repeats
 * that error. With no reported error: stderr, then the result text, then the
 * last 20 non-empty lines of raw stdout.
 */
const failureMessage = (output: {
  readonly reported: string;
  readonly stderr: string;
  readonly resultText: string;
  readonly stdout: string;
}): string => {
  const reported = output.reported.trim();
  const stderr = output.stderr.trim();
  if (reported !== "" && stderr !== "" && !stderr.includes(reported)) {
    return `${reported}\n\nstderr:\n${stderr}`;
  }
  if (stderr !== "") {
    return output.stderr;
  }
  if (reported !== "") {
    return output.reported;
  }
  if (output.resultText.trim() !== "") {
    return output.resultText;
  }
  const lines = output.stdout.split("\n").filter((l) => l.trim());
  return lines.slice(-20).join("\n");
};

const invokeAgent = (
  sandbox: SandboxService,
  sandboxRepoDir: string,
  prompt: string,
  provider: AgentProvider,
  idleTimeoutMs: number,
  completionTimeoutMs: number,
  completionSignals: readonly string[],
  onText: (text: string) => void,
  onToolCall: (name: string, formattedArgs: string) => void,
  onRawLine: (line: string) => void,
  onIdleWarning: (minutes: number) => void,
  onCompletionTimeout: (timeoutMs: number) => void,
  onContextWindow: (contextWindow: ContextWindow) => void,
  idleWarningIntervalMs: number = IDLE_WARNING_INTERVAL_MS,
  resumeSession?: string,
  forkSession?: boolean,
  signal?: AbortSignal,
): Effect.Effect<AgentInvocation, SandboxError> =>
  Effect.gen(function* () {
    let resultText = "";
    // Last error the agent reported in its own stream (see ParsedStreamEvent).
    let streamError: string | undefined;
    // The agent's words on a failure, used only to explain a non-zero exit.
    let failureDetail: string | undefined;
    let sessionId: string | undefined;
    let unusableSessionId: string | undefined;
    // The session the agent reported so far, for a failure to carry: the
    // iteration captures it to the host before the sandbox goes (see
    // keepFailedSession). Only ids that passed sessionIdEvent's check reach
    // `sessionId`, so an invalid id is never carried.
    const streamSession = (): { sessionId?: string } =>
      sessionId === undefined || sessionId === "" ? {} : { sessionId };
    let usage: IterationUsage | undefined;
    // The limit the agent reported stopping at, if any (see ParsedStreamEvent).
    let limitStop: LimitStopReason | undefined;
    // Accumulated assistant text, in order. Scanned (with resultText) for the
    // completion signal so a hanging process can be force-completed once the
    // signal is in the buffer (see ADR 0019). Kept apart from resultText:
    // some agents (Claude Code) continue one reply across several assistant
    // messages, then repeat only the last one as their final result (#970).
    let accumulatedOutput = "";
    // The iteration's output: the whole streamed text when the final result
    // only repeats its end, else the final result, else `fallback`.
    const getResult = (fallback: string): string => {
      if (resultText !== "" && accumulatedOutput.endsWith(resultText)) {
        return accumulatedOutput;
      }
      // A distinct final result may hold text that was never streamed.
      return resultText === "" ? fallback : resultText;
    };

    // Deferred that fails when the idle timer fires (no signal seen).
    const timeoutSignal = yield* Deferred.make<never, AgentIdleTimeoutError>();
    // Deferred that resolves successfully when the completion-grace timer
    // fires (signal seen but process hasn't exited). Resolving lets the race
    // hand control back to the orchestrator with the buffered output, which
    // still contains the signal so the existing completionSignal check works.
    const completionTimeoutDeferred = yield* Deferred.make<AgentInvocation>();
    // Timer and abort callbacks fire outside any fiber; they fork onto the
    // surrounding runtime rather than a fresh default one.
    const runFork = Runtime.runFork(yield* Effect.runtime());
    let timeoutFiber: Fiber.RuntimeFiber<unknown, unknown> | null = null;
    let completionDetected = false;

    // Periodic idle warning state
    let warningFiber: Fiber.RuntimeFiber<unknown, unknown> | null = null;
    let idleMinuteCounter = 0;
    // Set once the race below settles (success, failure, abort, idle or
    // completion timeout). The losing exec may still be streaming — e.g. a
    // `docker exec` outliving the run — and every line would otherwise fork
    // fresh timer fibers nobody interrupts, keeping the host process alive.
    let settled = false;

    const interruptFiber = (
      fiber: Fiber.RuntimeFiber<unknown, unknown> | null,
    ) => {
      if (fiber !== null) {
        runFork(Fiber.interrupt(fiber));
      }
    };

    const startWarningInterval = () => {
      interruptFiber(warningFiber);
      idleMinuteCounter = 0;
      warningFiber = runFork(
        Effect.gen(function* () {
          while (true) {
            yield* Effect.sleep(Duration.millis(idleWarningIntervalMs));
            idleMinuteCounter++;
            onIdleWarning(idleMinuteCounter);
          }
        }),
      );
    };

    const resetTimer = () => {
      interruptFiber(timeoutFiber);
      if (completionDetected) {
        // Post-signal grace window — successful resolution on expiry.
        timeoutFiber = runFork(
          Effect.gen(function* () {
            yield* Effect.sleep(Duration.millis(completionTimeoutMs));
            onCompletionTimeout(completionTimeoutMs);
            yield* Deferred.succeed(completionTimeoutDeferred, {
              result: getResult(accumulatedOutput),
              sessionId,
              unusableSessionId,
              usage,
            });
          }),
        );
      } else {
        // Pre-signal idle window — failure on expiry.
        timeoutFiber = runFork(
          Effect.gen(function* () {
            yield* Effect.sleep(Duration.millis(idleTimeoutMs));
            yield* Deferred.fail(
              timeoutSignal,
              new AgentIdleTimeoutError({
                message: `Agent idle for ${idleTimeoutMs / 1000} seconds — no output received. Increase the idleTimeoutSeconds option to allow longer silences.`,
                timeoutMs: idleTimeoutMs,
                ...streamSession(),
              }),
            );
          }),
        );
        // Reset warning interval on activity, idle-phase only.
        startWarningInterval();
      }
    };

    // Deferred that will be resolved (as a defect) when the AbortSignal fires.
    // Uses Effect.die so the abort reason propagates as-is to run().
    const abortDeferred = yield* Deferred.make<never>();
    let abortCleanup: (() => void) | null = null;
    if (signal) {
      if (signal.aborted) {
        return yield* Effect.die(signal.reason);
      }
      const onAbort = () => {
        runFork(Deferred.die(abortDeferred, signal.reason));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      abortCleanup = () => {
        signal.removeEventListener("abort", onAbort);
      };
    }

    resetTimer();

    // Folds one parsed stream event into the iteration's state.
    const applyParsed = (parsed: ParsedStreamEvent): void => {
      if (parsed.type === "text") {
        onText(parsed.text);
        accumulatedOutput += parsed.text;
      } else if (parsed.type === "context_window") {
        onContextWindow(parsed.contextWindow);
      } else if (parsed.type === "result") {
        resultText = parsed.result;
      } else if (parsed.type === "tool_call") {
        onToolCall(parsed.name, parsed.args);
      } else if (parsed.type === "session_id") {
        sessionId = parsed.sessionId;
        unusableSessionId = undefined;
      } else if (parsed.type === "unusable_session_id") {
        sessionId = undefined;
        unusableSessionId = parsed.sessionId;
      } else if (parsed.type === "usage") {
        usage = parsed.usage;
      } else if (parsed.type === "error") {
        streamError = parsed.message;
      } else if (parsed.type === "limit_stop") {
        limitStop = parsed.reason;
      } else if (parsed.type === "failure_detail") {
        failureDetail = parsed.message;
      }
    };

    const execEffect = Effect.gen(function* () {
      const printCmd = provider.buildPrintCommand({
        prompt,
        dangerouslySkipPermissions: true,
        resumeSession,
        forkSession,
      });
      const execResult = yield* sandbox.exec(printCmd.command, {
        onLine: (line) => {
          if (settled) {
            return;
          }
          // Surface the raw line FIRST so verbose mode/forwarders see every
          // stdout line the agent produced, including ones parseStreamLine
          // drops. Errors thrown by the callback are caught by the emitter
          // layer; isolate the parser path here so a broken forwarder cannot
          // skip parsing.
          try {
            onRawLine(line);
          } catch {
            // Swallow — must not skip parsing/timer logic below.
          }
          for (const parsed of provider.parseStreamLine(line)) {
            applyParsed(parsed);
          }
          // Check for the completion signal AFTER parsing this line so the
          // buffers contain everything seen so far. Flip to the
          // completion-grace timer the first time the signal appears.
          if (
            !completionDetected &&
            completionSignals.some(
              (sig) =>
                accumulatedOutput.includes(sig) || resultText.includes(sig),
            )
          ) {
            completionDetected = true;
            interruptFiber(warningFiber);
            warningFiber = null;
          }
          resetTimer();
        },
        cwd: sandboxRepoDir,
        stdin: printCmd.stdin,
      });

      // An agent stopped at a limit it was given (maxTurns, maxBudgetUsd)
      // exits non-zero, but the iteration ends like one that output no
      // completion signal: the run goes on to the next iteration.
      if (limitStop !== undefined && streamError === undefined) {
        return {
          result: getResult(execResult.stdout),
          sessionId,
          unusableSessionId,
          usage,
          limitStop,
        };
      }

      if (execResult.exitCode !== 0) {
        const errorDetail = failureMessage({
          reported: streamError ?? failureDetail ?? "",
          stderr: execResult.stderr,
          resultText,
          stdout: execResult.stdout,
        });
        return yield* new AgentError({
          message: `${provider.name} exited with code ${execResult.exitCode}:\n${errorDetail}`,
          ...streamSession(),
        });
      }

      // Some agents (pi, opencode) exit 0 after reporting a failure in their
      // stream. Treat the reported error as authoritative.
      if (streamError !== undefined) {
        return yield* new AgentError({
          message: `${provider.name} reported an error:\n${streamError}`,
          ...streamSession(),
        });
      }

      return {
        result: getResult(execResult.stdout),
        sessionId,
        unusableSessionId,
        usage,
      };
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          interruptFiber(timeoutFiber);
          timeoutFiber = null;
          interruptFiber(warningFiber);
          warningFiber = null;
        }),
      ),
    );

    let raced: Effect.Effect<
      AgentInvocation,
      AgentIdleTimeoutError | SandboxError
    > = Effect.raceFirst(execEffect, Deferred.await(timeoutSignal));
    raced = Effect.raceFirst(raced, Deferred.await(completionTimeoutDeferred));
    if (signal) {
      raced = Effect.raceFirst(raced, Deferred.await(abortDeferred));
    }

    return yield* raced.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          settled = true;
          abortCleanup?.();
          interruptFiber(timeoutFiber);
          timeoutFiber = null;
          interruptFiber(warningFiber);
          warningFiber = null;
        }),
      ),
    );
  });

/** An agent failure, which may carry the session the agent had reported. */
type AgentFailure = AgentError | AgentIdleTimeoutError;

/**
 * `error` carrying `session` as its captured session, or carrying none when
 * `session` is undefined.
 */
const withFailedSession = (
  error: AgentFailure,
  session: { sessionId: string; sessionFilePath?: string } | undefined,
): AgentFailure => {
  const kept = {
    message: error.message,
    ...(error.preservedWorktreePath === undefined
      ? {}
      : { preservedWorktreePath: error.preservedWorktreePath }),
    ...(session === undefined ? {} : { sessionId: session.sessionId }),
    ...(session?.sessionFilePath === undefined
      ? {}
      : { sessionFilePath: session.sessionFilePath }),
  };
  if (error instanceof AgentIdleTimeoutError) {
    return new AgentIdleTimeoutError({ ...kept, timeoutMs: error.timeoutMs });
  }
  return new AgentError({
    ...kept,
    ...(error.commits === undefined ? {} : { commits: error.commits }),
  });
};

const DEFAULT_COMPLETION_SIGNAL = "<promise>COMPLETE</promise>";
const DEFAULT_IDLE_TIMEOUT_SECONDS = 10 * 60; // 600 seconds
const DEFAULT_COMPLETION_TIMEOUT_SECONDS = 60;

export interface OrchestrateOptions {
  readonly hostRepoDir: string;
  readonly iterations: number;
  readonly hooks?: SandboxHooks;
  readonly prompt: string;
  readonly branch?: string;
  readonly provider: AgentProvider;
  readonly completionSignal?: string | string[];
  /** Idle timeout in seconds. If the agent produces no output for this long, it fails with AgentIdleTimeoutError. Default: 600 (10 minutes) */
  readonly idleTimeoutSeconds?: number;
  /**
   * Grace window in seconds after a completion signal is observed in the
   * agent's output. The agent process is expected to exit shortly after
   * emitting the signal; if it does not (because a spawned child is keeping
   * stdout open — see ADR 0019), this timer fires and the iteration resolves
   * successfully with the buffered output. Resets on every subsequent output
   * line, so trailing data (token-usage events, terminal `result` events,
   * structured-output tags) is still captured. Default: 60 seconds.
   */
  readonly completionTimeoutSeconds?: number;
  /** Optional name for the run, prepended to status messages as [name] */
  readonly name?: string;
  /** @internal Test-only override for the idle warning interval in milliseconds. Default: 60000 (1 minute). */
  readonly _idleWarningIntervalMs?: number;
  /** Resume a prior Claude Code session by ID. Applied to iteration 1 only. */
  readonly resumeSession?: string;
  /**
   * When true alongside `resumeSession`, fork the session instead of mutating
   * it — the parent JSONL stays intact and the agent writes a new session
   * under a fresh id. Applied to iteration 1 only. See ADR 0018.
   */
  readonly forkSession?: boolean;
  /** An AbortSignal that cancels the orchestration when aborted. */
  readonly signal?: AbortSignal;
  /** When true, skip prompt expansion (shell expression evaluation). Set for dynamic inline prompts. */
  readonly skipPromptExpansion?: boolean;
  /** Override default timeouts for built-in lifecycle steps. Unset keys keep their defaults. */
  readonly timeouts?: Timeouts;
  /** Forwarded to `withSandboxLifecycle` — see `SandboxLifecycleOptions.keepSourceBranch`. */
  readonly keepSourceBranch?: boolean;
}

/**
 * One iteration of a run: its agent session, token usage and context window.
 *
 * @see {@link https://www.aihero.dev/sandcastle/run#iterationresult}
 */
export interface IterationResult {
  /** The id of the iteration's agent session, or undefined when the agent provider reports none. */
  readonly sessionId?: string;
  /** The host path of the captured session file, or undefined when capture is off. */
  readonly sessionFilePath?: string;
  /** The token counts of the session's last assistant message, or undefined when they can't be read. */
  readonly usage?: IterationUsage;
  /** How full the context window got, or undefined when the agent reports no per-call figure. */
  readonly contextWindow?: ContextWindow;
  /** Why the iteration ended: the completion signal, a limit the agent stopped at, or the agent exiting on its own. */
  readonly stopReason:
    | "completion-signal"
    | "max-turns"
    | "max-budget"
    | "exited";
}

export interface OrchestrateResult {
  /** Per-iteration results (use `iterations.length` for the count). */
  readonly iterations: IterationResult[];
  /** The matched completion signal string, or undefined if none fired. */
  readonly completionSignal?: string;
  readonly stdout: string;
  readonly commits: { sha: string }[];
  readonly branch: string;
  /** Host path to the preserved worktree from the last iteration, set when the worktree was left behind due to uncommitted changes on a successful run. */
  readonly preservedWorktreePath?: string;
}

export const orchestrate = (
  options: OrchestrateOptions,
): Effect.Effect<
  OrchestrateResult,
  SandboxError,
  SandboxFactory | Display | AgentStreamEmitter
> => {
  const idleTimeoutMs =
    (options.idleTimeoutSeconds ?? DEFAULT_IDLE_TIMEOUT_SECONDS) * 1000;
  const completionTimeoutMs =
    (options.completionTimeoutSeconds ?? DEFAULT_COMPLETION_TIMEOUT_SECONDS) *
    1000;
  return Effect.gen(function* () {
    const factory = yield* SandboxFactory;
    const display = yield* Display;
    const streamEmitter = yield* AgentStreamEmitter;
    // The agent's stream callbacks fire outside any fiber; they fork their
    // display and emitter effects onto the surrounding runtime.
    const runFork = Runtime.runFork(yield* Effect.runtime());
    const { hostRepoDir, iterations, hooks, prompt, branch, provider } =
      options;
    const { sessionStorage } = provider;
    let completionSignals: string[];
    if (options.completionSignal === undefined) {
      completionSignals = [DEFAULT_COMPLETION_SIGNAL];
    } else if (Array.isArray(options.completionSignal)) {
      completionSignals = options.completionSignal;
    } else {
      completionSignals = [options.completionSignal];
    }

    const label = (msg: string): string =>
      options.name !== undefined && options.name !== ""
        ? `[${options.name}] ${msg}`
        : msg;

    const allCommits: { sha: string }[] = [];
    const allIterations: IterationResult[] = [];
    let allStdout = "";
    let resolvedBranch = "";
    let iterationPreservedPath: string | undefined;

    // Helper: check abort signal and bail via defect so run() can
    // re-throw the signal's reason verbatim (no Sandcastle wrapping).
    const checkAbort = (): Effect.Effect<void> =>
      options.signal?.aborted === true
        ? Effect.die(options.signal.reason)
        : Effect.void;

    for (let i = 1; i <= iterations; i++) {
      yield* checkAbort();
      yield* display.status(label(`Iteration ${i}/${iterations}`), "info");

      const sandboxResult = yield* factory
        .withSandbox(
          (
            { hostWorktreePath, sandboxRepoPath, applyToHost, bindMountHandle },
            sandbox,
          ) =>
            withSandboxLifecycle(
              {
                hostRepoDir,
                sandboxRepoDir: sandboxRepoPath,
                hooks,
                branch,
                hostWorktreePath,
                applyToHost,
                signal: options.signal,
                timeouts: options.timeouts,
                keepSourceBranch: options.keepSourceBranch,
              },
              sandbox,
              (ctx) =>
                Effect.gen(function* () {
                  // Resume session: transfer JSONL from host to sandbox before iteration 1
                  const iterationResumeSession =
                    i === 1 ? options.resumeSession : undefined;
                  const iterationForkSession =
                    i === 1 ? options.forkSession : undefined;
                  if (
                    iterationResumeSession !== undefined &&
                    iterationResumeSession !== "" &&
                    bindMountHandle &&
                    sessionStorage
                  ) {
                    yield* display.status(label("Resuming session"), "info");
                    yield* Effect.tryPromise({
                      try: () =>
                        sessionStorage.resumeIntoSandbox({
                          hostCwd: hostRepoDir,
                          sandboxCwd: ctx.sandboxRepoDir,
                          sessionId: iterationResumeSession,
                          handle: bindMountHandle,
                        }),
                      catch: (e) =>
                        new SessionCaptureError({
                          message: `Session resume failed: ${e instanceof Error ? e.message : String(e)}`,
                          sessionId: iterationResumeSession,
                        }),
                    });
                  }

                  // Preprocess prompt (run !`command` expressions inside sandbox).
                  // Inline prompts pass through literally — skip expansion.
                  const fullPrompt =
                    options.skipPromptExpansion === true
                      ? prompt
                      : yield* preprocessPrompt(
                          prompt,
                          ctx,
                          options.timeouts?.promptExpansionMs,
                        );

                  yield* display.status(label("Agent started"), "success");

                  // Every display write and stream event the agent's output
                  // forks is tracked, so the iteration can wait for them to
                  // land before it returns: a run() that has settled (even by
                  // abort) must not still be appending to its log file.
                  const pendingOutput = new Set<Fiber.RuntimeFiber<void>>();
                  const forkOutput = (effect: Effect.Effect<void>) => {
                    const fiber = runFork(effect);
                    pendingOutput.add(fiber);
                    fiber.addObserver(() => {
                      pendingOutput.delete(fiber);
                    });
                  };
                  // Invoke the agent — buffer text deltas so Pi's single-token
                  // chunks are displayed as readable multi-word lines.
                  const textBuffer = new TextDeltaBuffer((chunk) => {
                    forkOutput(display.textChunk(chunk));
                    forkOutput(
                      streamEmitter.emit({
                        type: "text",
                        message: chunk,
                        iteration: i,
                        timestamp: new Date(),
                      }),
                    );
                  });
                  const onText = (text: string) => {
                    textBuffer.write(text);
                  };
                  const onToolCall = (name: string, formattedArgs: string) => {
                    textBuffer.flush();
                    forkOutput(display.toolCall(name, formattedArgs));
                    forkOutput(
                      streamEmitter.emit({
                        type: "toolCall",
                        name,
                        formattedArgs,
                        iteration: i,
                        timestamp: new Date(),
                      }),
                    );
                  };
                  const onRawLine = (line: string) => {
                    forkOutput(
                      streamEmitter.emit({
                        type: "raw",
                        line,
                        iteration: i,
                        timestamp: new Date(),
                      }),
                    );
                  };
                  const onIdleWarning = (minutes: number) => {
                    const msg =
                      minutes === 1
                        ? "Agent idle for 1 minute"
                        : `Agent idle for ${minutes} minutes`;
                    forkOutput(display.status(label(msg), "warn"));
                  };
                  const onCompletionTimeout = (timeoutMs: number) => {
                    forkOutput(
                      display.status(
                        label(
                          `Completion signal seen but agent process is hanging — force-completing after ${timeoutMs / 1000}s grace window.`,
                        ),
                        "warn",
                      ),
                    );
                  };
                  // Last call wins: each event is one model call, and the last
                  // call's input is the context size (see ContextWindow).
                  let contextWindow: ContextWindow | undefined;
                  const onContextWindow = (cw: ContextWindow) => {
                    contextWindow = cw;
                  };
                  // A failed agent's session is captured as a best effort,
                  // while the sandbox is still alive, so a later run can
                  // resume it. The error keeps the session's id only when the
                  // capture worked; a failed capture never replaces it.
                  const keepFailedSession = (
                    error: AgentFailure,
                  ): Effect.Effect<AgentFailure> =>
                    Effect.gen(function* () {
                      const failedSessionId = error.sessionId;
                      if (
                        !provider.captureSessions ||
                        !sessionStorage ||
                        failedSessionId === undefined ||
                        failedSessionId === "" ||
                        !bindMountHandle
                      ) {
                        return withFailedSession(error, undefined);
                      }
                      yield* display.status(label("Capturing session"), "info");
                      const captured = yield* Effect.tryPromise(() =>
                        sessionStorage.captureToHost({
                          hostCwd: hostRepoDir,
                          sandboxCwd: ctx.sandboxRepoDir,
                          sessionId: failedSessionId,
                          handle: bindMountHandle,
                        }),
                      ).pipe(
                        Effect.as(true),
                        Effect.catchAllCause(() => Effect.succeed(false)),
                      );
                      if (!captured) {
                        return withFailedSession(error, undefined);
                      }
                      const failedSessionFile =
                        sessionStorage.hostSessionFilePath(
                          hostRepoDir,
                          failedSessionId,
                        );
                      return withFailedSession(error, {
                        sessionId: failedSessionId,
                        ...(failedSessionFile === undefined
                          ? {}
                          : { sessionFilePath: failedSessionFile }),
                      });
                    });
                  const {
                    result: agentOutput,
                    sessionId,
                    unusableSessionId,
                    usage: streamUsage,
                    limitStop,
                  } = yield* invokeAgent(
                    ctx.sandbox,
                    ctx.sandboxRepoDir,
                    fullPrompt,
                    provider,
                    idleTimeoutMs,
                    completionTimeoutMs,
                    completionSignals,
                    onText,
                    onToolCall,
                    onRawLine,
                    onIdleWarning,
                    onCompletionTimeout,
                    onContextWindow,
                    options._idleWarningIntervalMs,
                    iterationResumeSession,
                    iterationForkSession,
                    options.signal,
                  ).pipe(
                    // On every exit, abort included: flush the buffered text
                    // deltas, then wait for the output forked so far.
                    Effect.ensuring(
                      Effect.suspend(() => {
                        textBuffer.dispose();
                        return Fiber.awaitAll([...pendingOutput]);
                      }),
                    ),
                    Effect.catchAll(
                      (error): Effect.Effect<never, SandboxError> =>
                        error instanceof AgentError ||
                        error instanceof AgentIdleTimeoutError
                          ? Effect.flatMap(
                              keepFailedSession(error),
                              Effect.fail,
                            )
                          : Effect.fail(error),
                    ),
                  );

                  yield* display.status(label("Agent stopped"), "info");
                  if (limitStop !== undefined) {
                    yield* display.status(
                      label(
                        limitStop === "max-turns"
                          ? "Agent reached its turn limit (maxTurns)"
                          : "Agent reached its budget limit (maxBudgetUsd)",
                      ),
                      "warn",
                    );
                  }

                  // Capture session while sandbox is still alive. Usage from the
                  // stream (e.g. Codex's turn.completed) is the baseline; a
                  // session-parsed value below overrides it when available.
                  let sessionFilePath: string | undefined;
                  let usage: IterationUsage | undefined = streamUsage;
                  if (
                    unusableSessionId !== undefined &&
                    provider.captureSessions &&
                    sessionStorage &&
                    bindMountHandle
                  ) {
                    return yield* new SessionCaptureError({
                      message:
                        "Session capture failed: the agent's session id isn't a plain file name, so Sandcastle captured nothing.",
                      sessionId: unusableSessionId,
                    });
                  }
                  if (
                    provider.captureSessions &&
                    sessionStorage &&
                    sessionId !== undefined &&
                    sessionId !== "" &&
                    bindMountHandle
                  ) {
                    yield* display.status(label("Capturing session"), "info");
                    yield* Effect.tryPromise({
                      try: () =>
                        sessionStorage.captureToHost({
                          hostCwd: hostRepoDir,
                          sandboxCwd: ctx.sandboxRepoDir,
                          sessionId,
                          handle: bindMountHandle,
                        }),
                      catch: (e) =>
                        new SessionCaptureError({
                          message: `Session capture failed: ${e instanceof Error ? e.message : String(e)}`,
                          sessionId,
                        }),
                    });
                    sessionFilePath = sessionStorage.hostSessionFilePath(
                      hostRepoDir,
                      sessionId,
                    );

                    // Parse token usage and the context window from the
                    // captured session JSONL
                    if (
                      provider.parseSessionUsage ||
                      provider.parseSessionContextWindow
                    ) {
                      const content = yield* Effect.promise(() =>
                        sessionStorage
                          .readHostSession(hostRepoDir, sessionId)
                          .catch(() => undefined as string | undefined),
                      );
                      if (content !== undefined && content !== "") {
                        const parsedUsage =
                          provider.parseSessionUsage?.(content);
                        if (parsedUsage) {
                          usage = parsedUsage;
                        }
                        const parsedContextWindow =
                          provider.parseSessionContextWindow?.(content);
                        if (parsedContextWindow) {
                          contextWindow = parsedContextWindow;
                        }
                      }
                    }
                  }

                  // Check completion signal
                  const matchedSignal = completionSignals.find((sig) =>
                    agentOutput.includes(sig),
                  );
                  let stopReason: IterationStopReason = "exited";
                  if (matchedSignal !== undefined) {
                    stopReason = "completion-signal";
                  } else if (limitStop !== undefined) {
                    stopReason = limitStop;
                  }
                  return {
                    completionSignal: matchedSignal,
                    stopReason,
                    stdout: agentOutput,
                    sessionId,
                    sessionFilePath,
                    usage,
                    contextWindow,
                  } as const;
                }),
            ),
        )
        .pipe(
          // The error lists the run's commits, as the result would have: the
          // earlier iterations' commits, then the failed iteration's.
          Effect.mapError((error) =>
            error instanceof AgentError &&
            error.commits !== undefined &&
            allCommits.length > 0
              ? withCommits(error, [...allCommits, ...error.commits])
              : error,
          ),
          // A failed iteration ends the run before run() prints the context
          // window lines, so print the completed iterations' lines here.
          Effect.tapError(() =>
            Effect.forEach(buildContextWindowLines(allIterations), (line) =>
              display.text(line),
            ),
          ),
        );

      const lifecycleResult = sandboxResult.value;
      iterationPreservedPath = sandboxResult.preservedWorktreePath;

      allCommits.push(...lifecycleResult.commits);
      allStdout += lifecycleResult.result.stdout;
      resolvedBranch = lifecycleResult.branch;

      allIterations.push({
        sessionId: lifecycleResult.result.sessionId,
        sessionFilePath: lifecycleResult.result.sessionFilePath,
        usage: lifecycleResult.result.usage,
        contextWindow: lifecycleResult.result.contextWindow,
        stopReason: lifecycleResult.result.stopReason,
      });

      if (lifecycleResult.result.completionSignal !== undefined) {
        yield* display.status(
          label(`Agent signaled completion after ${i} iteration(s).`),
          "success",
        );
        return {
          iterations: allIterations,
          completionSignal: lifecycleResult.result.completionSignal,
          stdout: allStdout,
          commits: allCommits,
          branch: resolvedBranch,
          preservedWorktreePath: iterationPreservedPath,
        };
      }
    }

    yield* display.status(
      label(`Reached max iterations (${iterations}).`),
      "info",
    );
    return {
      iterations: allIterations,
      completionSignal: undefined,
      stdout: allStdout,
      commits: allCommits,
      branch: resolvedBranch,
      preservedWorktreePath: iterationPreservedPath,
    };
  });
};
