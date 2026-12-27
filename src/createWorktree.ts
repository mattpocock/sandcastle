import { NodeContext, NodeFileSystem } from "@effect/platform-node";
import { join } from "node:path";
import { assertInteractiveSupported } from "./nativeSandboxProvider.js";
import { Effect, Layer } from "effect";
import { unwrapping } from "./unwrapped.js";
import type { AgentProvider } from "./AgentProvider.js";
import { ClackDisplay, Display, FileDisplay } from "./Display.js";
import { preprocessPrompt } from "./PromptPreprocessor.js";
import { resolvePrompt } from "./PromptResolver.js";
import type { ResolvedPrompt } from "./PromptResolver.js";
import {
  reuseSandboxFactoryLayer,
  makeSandboxFromHandle,
  resolveNewWorktreeGitMounts,
  SANDBOX_REPO_DIR,
} from "./SandboxFactory.js";
import type {
  MountEntry,
  SandboxInfo,
  SandboxService,
} from "./SandboxFactory.js";
import { patchGitMountsForWindows, removeMountTempDirs } from "./mountUtils.js";
import { withSandboxLifecycle, runHostHooks } from "./SandboxLifecycle.js";
import type { SandboxHooks } from "./SandboxLifecycle.js";
import type {
  SandboxProvider,
  MergeToHeadBranchStrategy,
  NamedBranchStrategy,
  BindMountSandboxHandle,
  IsolatedSandboxHandle,
  NoSandboxHandle,
} from "./SandboxProvider.js";
import type { CloseResult, Sandbox } from "./createSandbox.js";
import { createSandboxFromWorktree } from "./createSandbox.js";
import type { InteractiveResult } from "./interactive.js";
import {
  buildAgentStreamHandler,
  buildCompletionMessage,
  buildContextWindowLines,
  buildLogFilename,
  printFileDisplayStartup,
} from "./run.js";
import type { LoggingOption, Timeouts } from "./run.js";
import { orchestrate } from "./Orchestrator.js";
import type { IterationResult } from "./Orchestrator.js";
import { agentStreamEmitterLayer } from "./AgentStreamEmitter.js";
import { resolveEnv } from "./EnvResolver.js";
import { mergeProviderEnv } from "./mergeProviderEnv.js";
import {
  startBindMountSandbox,
  startIsolatedSandbox,
  startSandbox,
} from "./startSandbox.js";
import { syncOut } from "./syncOut.js";
import * as WorktreeManager from "./WorktreeManager.js";
import { copyToWorktree } from "./CopyToWorktree.js";
import { resolveCwd } from "./resolveCwd.js";
import { assertResumeSessionExists } from "./resumePrecheck.js";
import {
  substitutePromptArgs,
  validateNoArgsWithInlinePrompt,
  validateNoBuiltInArgOverride,
  BUILT_IN_PROMPT_ARG_KEYS,
} from "./PromptArgumentSubstitution.js";
import type { PromptArgs } from "./PromptArgumentSubstitution.js";
import { noSandbox } from "./sandboxes/no-sandbox.js";
import { raceAbortSignal } from "./raceAbortSignal.js";
import { validateTimeoutOptions } from "./validateTimeouts.js";

/** Runs an Effect, rejecting with its own error (not a `FiberFailure`). */
const runPromise = unwrapping(Effect.runPromise);

/**
 * The branch strategies `createWorktree()` accepts: every one but head.
 *
 * @see {@link https://www.aihero.dev/sandcastle/create-worktree#worktreebranchstrategy}
 */
export type WorktreeBranchStrategy =
  | MergeToHeadBranchStrategy
  | NamedBranchStrategy;

/**
 * The options of `createWorktree()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/create-worktree#createworktreeoptions}
 */
export interface CreateWorktreeOptions {
  /** The branch strategy, merge-to-head or a named branch. */
  readonly branchStrategy: WorktreeBranchStrategy;
  /** The host repo directory, `process.cwd()` by default. */
  readonly cwd?: string;
  /** Paths relative to the host repo root to copy into the worktree at creation time. */
  readonly copyToWorktree?: string[];
  /** Lifecycle hooks, of which only `host.onWorktreeReady` runs here. */
  readonly hooks?: SandboxHooks;
  /** Timeouts for the built-in steps of creating the worktree. */
  readonly timeouts?: Timeouts;
}

/**
 * Options for {@link Worktree.interactive}.
 *
 * @deprecated `wt.interactive()` is unsupported and will be removed in a
 * future minor release.
 */
export interface WorktreeInteractiveOptions {
  /** Agent provider to use (e.g. claudeCode("opus")) */
  readonly agent: AgentProvider;
  /** Sandbox provider (e.g. docker(), noSandbox()). Defaults to noSandbox(). */
  readonly sandbox?: SandboxProvider;
  /** Inline prompt string (mutually exclusive with promptFile). */
  readonly prompt?: string;
  /** Path to a prompt file (mutually exclusive with prompt). */
  readonly promptFile?: string;
  /** Optional name for the interactive session. */
  readonly name?: string;
  /** Hooks to run during sandbox lifecycle */
  readonly hooks?: SandboxHooks;
  /** Key-value map for {{KEY}} placeholder substitution in prompts */
  readonly promptArgs?: PromptArgs;
  /** Environment variables to inject into the sandbox. */
  readonly env?: Record<string, string>;
  /**
   * An `AbortSignal` that cancels the interactive session when aborted.
   *
   * - If `signal.aborted` is already `true` at entry, rejects immediately.
   * - Aborting during an active session kills the agent subprocess.
   * - The worktree is preserved on disk after abort.
   * - The `Worktree` handle remains usable for subsequent operations.
   * - The rejected promise surfaces `signal.reason` via
   *   `signal.throwIfAborted()` — no Sandcastle-specific wrapping.
   */
  readonly signal?: AbortSignal;
}

/**
 * The options of `Worktree.run()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/create-worktree#worktreerunoptions}
 */
export interface WorktreeRunOptions {
  /** The agent provider, such as `claudeCode("opus")`. */
  readonly agent: AgentProvider;
  /** The sandbox provider, such as `docker()`. */
  readonly sandbox: SandboxProvider;
  /** Inline prompt string (mutually exclusive with promptFile). */
  readonly prompt?: string;
  /** Path to a prompt file (mutually exclusive with prompt). */
  readonly promptFile?: string;
  /** Key-value map for {{KEY}} placeholder substitution in prompts */
  readonly promptArgs?: PromptArgs;
  /** Maximum iterations to run (default: 1). */
  readonly maxIterations?: number;
  /** Substring(s) the agent emits to stop the iteration loop early. */
  readonly completionSignal?: string | string[];
  /** Idle timeout in seconds. Default: 600. */
  readonly idleTimeoutSeconds?: number;
  /** How long, in seconds, the agent may produce no output after the completion signal before the iteration ends, 60 by default. */
  readonly completionTimeoutSeconds?: number;
  /** Optional name for the run. */
  readonly name?: string;
  /** Logging mode. */
  readonly logging?: LoggingOption;
  /** Hooks to run during sandbox lifecycle */
  readonly hooks?: SandboxHooks;
  /** Environment variables to inject into the sandbox. */
  readonly env?: Record<string, string>;
  /** The id of an agent session to resume in the first iteration. */
  readonly resumeSession?: string;
  /** An `AbortSignal` that cancels the run, leaving the worktree on disk and usable. */
  readonly signal?: AbortSignal;
}

/**
 * What `Worktree.run()` resolves with.
 *
 * @see {@link https://www.aihero.dev/sandcastle/create-worktree#worktreerunresult}
 */
export interface WorktreeRunResult {
  /** Per-iteration results (use `iterations.length` for the count). */
  readonly iterations: IterationResult[];
  /** The matched completion signal string, or undefined if none fired. */
  readonly completionSignal?: string;
  /** Combined stdout output from all agent iterations. */
  readonly stdout: string;
  /** List of commits made by the agent during the run. */
  readonly commits: { sha: string }[];
  /** The branch name the agent worked on. */
  readonly branch: string;
  /** Path to the log file, if logging was drained to a file. */
  readonly logFilePath?: string;
}

/**
 * The options of `Worktree.createSandbox()`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/create-worktree#worktreecreatesandboxoptions}
 */
export interface WorktreeCreateSandboxOptions {
  /** The sandbox provider, such as `docker()`. */
  readonly sandbox: SandboxProvider;
  /** Lifecycle hooks grouped by execution location (host or sandbox). */
  readonly hooks?: SandboxHooks;
  /** Paths relative to the host repo root to copy into the worktree at creation time. */
  readonly copyToWorktree?: string[];
  /** Timeouts for the built-in steps of creating the sandbox. */
  readonly timeouts?: Timeouts;
  /** @internal Test-only overrides to bypass the sandbox provider. */
  readonly _test?: {
    readonly buildSandbox?: (sandboxDir: string) => SandboxService;
  };
}

/**
 * A worktree on the host that runs and sandboxes can share.
 *
 * @see {@link https://www.aihero.dev/sandcastle/create-worktree#worktree}
 */
export interface Worktree {
  /** The branch the worktree is on. */
  readonly branch: string;
  /** The host path of the worktree. */
  readonly worktreePath: string;
  /** Run an AFK agent in this worktree with a required sandbox. */
  run(options: WorktreeRunOptions): Promise<WorktreeRunResult>;
  /**
   * Run an interactive agent session in this worktree.
   *
   * @deprecated `wt.interactive()` is unsupported and will be removed in a
   * future minor release.
   */
  interactive(options: WorktreeInteractiveOptions): Promise<InteractiveResult>;
  /** Creates a reusable sandbox on this worktree. */
  createSandbox(options: WorktreeCreateSandboxOptions): Promise<Sandbox>;
  /** Removes the worktree, unless it has uncommitted changes. */
  close(): Promise<CloseResult>;
  /** Auto cleanup via `await using`. */
  [Symbol.asyncDispose](): Promise<void>;
}

/**
 * @internal Substitutes `{{KEY}}` prompt arguments into a
 * `worktree.interactive()` template prompt, with the built-in
 * `SOURCE_BRANCH` / `TARGET_BRANCH`. An inline prompt must not carry
 * arguments and passes through; no prompt at all gives "".
 */
const substituteInteractivePromptArgs = (
  resolved: ResolvedPrompt | undefined,
  args: {
    readonly promptArgs: PromptArgs | undefined;
    readonly hostRepoDir: string;
    readonly sourceBranch: string;
  },
) =>
  Effect.gen(function* () {
    const rawPrompt = resolved?.text ?? "";
    if (resolved?.source === "inline") {
      yield* validateNoArgsWithInlinePrompt(args.promptArgs ?? {});
      return rawPrompt;
    }
    if (resolved === undefined) {
      return rawPrompt;
    }
    const userArgs = args.promptArgs ?? {};
    yield* validateNoBuiltInArgOverride(userArgs);
    // TARGET_BRANCH is the host's active branch at run() time, matching
    // top-level run(): the branch merge-to-head merges back into.
    const currentHostBranch = yield* WorktreeManager.getCurrentBranch(
      args.hostRepoDir,
    );
    return yield* substitutePromptArgs(
      rawPrompt,
      {
        SOURCE_BRANCH: args.sourceBranch,
        TARGET_BRANCH: currentHostBranch,
        ...userArgs,
      },
      new Set<string>(BUILT_IN_PROMPT_ARG_KEYS),
    );
  });

/**
 * @internal The env for a worktree's sandbox: `.sandcastle/.env` merged with
 * the agent's and sandbox provider's env, then the caller's `overrides`.
 */
const resolveWorktreeEnv = (
  hostRepoDir: string,
  sources: {
    readonly agentProviderEnv: Record<string, string>;
    readonly sandboxProviderEnv: Record<string, string>;
    readonly overrides: Record<string, string> | undefined;
  },
) =>
  resolveEnv(hostRepoDir).pipe(
    Effect.map((resolvedEnv) => ({
      ...mergeProviderEnv({
        resolvedEnv,
        agentProviderEnv: sources.agentProviderEnv,
        sandboxProviderEnv: sources.sandboxProviderEnv,
      }),
      ...sources.overrides,
    })),
  );

/** @internal The host repo's git mounts, patched for a Windows worktree (ADR-0006). */
const resolveWorktreeGitMounts = (hostRepoDir: string, worktreePath: string) =>
  resolveNewWorktreeGitMounts(hostRepoDir).pipe(
    Effect.flatMap((rawGitMounts) =>
      patchGitMountsForWindows(rawGitMounts, worktreePath, SANDBOX_REPO_DIR),
    ),
  );

/**
 * @internal Starts the sandbox for `worktree.run()`. Returns its handle, the
 * repo dir inside it, the git mounts (bind-mount only) whose temp dirs must be
 * removed once the sandbox closes, and how the run reaches the host: an
 * isolated sandbox syncs its commits back to the host worktree, a bind-mount
 * one hands its handle to session capture.
 */
const startWorktreeRunSandbox = (
  sandboxProvider: SandboxProvider,
  target: {
    readonly hostRepoDir: string;
    readonly worktreePath: string;
    readonly env: Record<string, string>;
    readonly copyPaths: string[] | undefined;
  },
) =>
  Effect.gen(function* () {
    const { hostRepoDir, worktreePath, env } = target;
    const noMounts: MountEntry[] = [];
    if (sandboxProvider.tag === "isolated") {
      const startResult = yield* startIsolatedSandbox({
        provider: sandboxProvider,
        hostRepoDir: worktreePath,
        env,
        copyPaths: target.copyPaths,
        copySourceDir: hostRepoDir,
      });
      const hostLink: HostLink = {
        applyToHost: () => syncOut(worktreePath, startResult.handle),
      };
      return { ...toStarted(startResult), gitMounts: noMounts, hostLink };
    }
    if (sandboxProvider.tag === "none") {
      const startResult = yield* startSandbox({
        provider: sandboxProvider,
        hostRepoDir,
        env,
        worktreeOrRepoPath: worktreePath,
      });
      const hostLink: HostLink = {};
      return { ...toStarted(startResult), gitMounts: noMounts, hostLink };
    }
    const gitMounts = yield* resolveWorktreeGitMounts(
      hostRepoDir,
      worktreePath,
    );
    const startResult = yield* startBindMountSandbox({
      provider: sandboxProvider,
      hostRepoDir,
      env,
      worktreeOrRepoPath: worktreePath,
      gitMounts,
      repoDir: SANDBOX_REPO_DIR,
    });
    const hostLink: HostLink = { bindMountHandle: startResult.handle };
    return { ...toStarted(startResult), gitMounts, hostLink };
  });

/**
 * @internal How a started sandbox reaches the host worktree: `applyToHost`
 * for an isolated sandbox, `bindMountHandle` (for session capture) for a
 * bind-mount one, neither for no sandbox.
 */
type HostLink = Pick<SandboxInfo, "applyToHost" | "bindMountHandle">;

/** @internal `applyToHost` for a sandbox that shares the host worktree. */
const skipHostSync = () => Effect.void;

/** @internal A started sandbox's handle and the repo dir inside it. */
const toStarted = (startResult: {
  readonly handle:
    | BindMountSandboxHandle
    | IsolatedSandboxHandle
    | NoSandboxHandle;
  readonly worktreePath: string;
}): {
  readonly handle:
    | BindMountSandboxHandle
    | IsolatedSandboxHandle
    | NoSandboxHandle;
  readonly sandboxRepoDir: string;
} => ({ handle: startResult.handle, sandboxRepoDir: startResult.worktreePath });

/**
 * @internal A SandboxFactory layer that reuses a sandbox `worktree.run()`
 * already started, reaching the host through its `hostLink`.
 */
const reuseStartedSandboxLayer = (
  handle: BindMountSandboxHandle | IsolatedSandboxHandle | NoSandboxHandle,
  hostLink: HostLink,
  paths: {
    readonly hostWorktreePath: string;
    readonly sandboxRepoPath: string;
  },
) =>
  reuseSandboxFactoryLayer(
    {
      ...paths,
      applyToHost: hostLink.applyToHost ?? skipHostSync,
      bindMountHandle: hostLink.bindMountHandle,
    },
    makeSandboxFromHandle(handle),
  );

/**
 * @internal A `worktree.run()`'s logging (default: a file under
 * `.sandcastle/logs/`) and its display: file logging prints the startup
 * banner and writes to the log file, anything else uses the terminal.
 */
const resolveWorktreeRunDisplay = (
  opts: WorktreeRunOptions,
  hostRepoDir: string,
  branch: string,
): {
  readonly resolvedLogging: LoggingOption;
  readonly runDisplayLayer: Layer.Layer<Display>;
} => {
  const resolvedLogging: LoggingOption = opts.logging ?? {
    type: "file",
    path: join(
      hostRepoDir,
      ".sandcastle",
      "logs",
      buildLogFilename(branch, undefined, opts.name),
    ),
  };
  if (resolvedLogging.type !== "file") {
    return { resolvedLogging, runDisplayLayer: ClackDisplay.layer };
  }
  printFileDisplayStartup({
    logPath: resolvedLogging.path,
    agentName: opts.name,
    branch,
  });
  return {
    resolvedLogging,
    runDisplayLayer: Layer.provide(
      FileDisplay.layer(resolvedLogging.path, {
        timestamps: resolvedLogging.timestamps,
      }),
      NodeFileSystem.layer,
    ),
  };
};

/**
 * Creates a worktree on the host that several runs and sandboxes can share.
 *
 * @see {@link https://www.aihero.dev/sandcastle/create-worktree#createworktree}
 */
export const createWorktree = async (
  options: CreateWorktreeOptions,
): Promise<Worktree> => {
  validateTimeoutOptions(options);

  const branch =
    options.branchStrategy.type === "branch"
      ? options.branchStrategy.branch
      : undefined;

  const baseBranch =
    options.branchStrategy.type === "branch"
      ? options.branchStrategy.baseBranch
      : undefined;

  // Captured for the worktree's run/interactive/createSandbox methods so they
  // can route the branch correctly into `SandboxLifecycle`: in `merge-to-head`
  // mode they pass `branch: undefined` (to trigger the merge step) plus
  // `keepSourceBranch: true` (so the worktree's source branch survives).
  const isMergeToHead = options.branchStrategy.type === "merge-to-head";

  const { hostRepoDir, worktreeInfo } = await Effect.gen(function* () {
    const repoDir = yield* resolveCwd(options.cwd);
    const timeoutMs = options.timeouts?.worktreeCreationMs;
    yield* WorktreeManager.pruneStale(repoDir, { timeoutMs }).pipe(
      Effect.catchAll(() => Effect.void),
    );
    const info = yield* WorktreeManager.create(repoDir, {
      branch,
      baseBranch,
      timeoutMs,
    });
    yield* Effect.gen(function* () {
      if (options.copyToWorktree && options.copyToWorktree.length > 0) {
        yield* copyToWorktree(
          options.copyToWorktree,
          repoDir,
          info.path,
          options.timeouts?.copyToWorktreeMs,
        );
      }
      // Run host.onWorktreeReady hooks after copyToWorktree, before sandbox creation
      const onWorktreeReady = options.hooks?.host?.onWorktreeReady;
      if (onWorktreeReady !== undefined && onWorktreeReady.length > 0) {
        yield* runHostHooks(onWorktreeReady, info.path);
      }
      // No handle is returned, so nothing would close it: give its lock back.
    }).pipe(Effect.onError(() => WorktreeManager.release(info.path)));
    return { hostRepoDir: repoDir, worktreeInfo: info };
  }).pipe(Effect.provide(NodeContext.layer), runPromise);

  let closed = false;

  const close = async (): Promise<CloseResult> => {
    if (closed) {
      return { preservedWorktreePath: undefined };
    }
    closed = true;

    return Effect.gen(function* () {
      const changes = yield* WorktreeManager.checkWorktreeChanges(
        worktreeInfo.path,
      );

      if (changes !== "clean") {
        return { preservedWorktreePath: worktreeInfo.path };
      }

      yield* WorktreeManager.remove(worktreeInfo.path).pipe(
        Effect.catchAll(() => Effect.void),
      );

      // merge-to-head: the temp branch only outlives each wt.run() so the
      // handle can be reused. Once the handle is closed, delete it, unless it
      // holds commits that never reached another branch (e.g. a failed merge).
      if (isMergeToHead) {
        yield* WorktreeManager.deleteTempBranchIfUnused(
          hostRepoDir,
          worktreeInfo.branch,
        ).pipe(Effect.catchAll(() => Effect.void));
      }

      return { preservedWorktreePath: undefined };
    }).pipe(
      // Removed or kept, the worktree is free for another run now.
      Effect.ensuring(WorktreeManager.release(worktreeInfo.path)),
      Effect.provide(NodeContext.layer),
      runPromise,
    );
  };

  const worktreeInteractive = async (
    opts: WorktreeInteractiveOptions,
  ): Promise<InteractiveResult> => {
    // If signal is already aborted, reject immediately without any setup
    opts.signal?.throwIfAborted();

    const { prompt, promptFile, hooks, agent: provider } = opts;
    const resolvedSandbox = opts.sandbox ?? noSandbox();
    assertInteractiveSupported(resolvedSandbox);

    // Validate buildInteractiveArgs is available
    const buildInteractiveArgs = provider.buildInteractiveArgs?.bind(provider);
    if (!buildInteractiveArgs) {
      throw new Error(
        `Agent provider "${provider.name}" does not support buildInteractiveArgs, required for interactive sessions.`,
      );
    }

    const inner = Effect.gen(function* () {
      const d = yield* Display;

      // 1. Resolve prompt (from string or file), or skip if neither provided
      const resolved =
        prompt !== undefined || promptFile !== undefined
          ? yield* resolvePrompt({ prompt, promptFile })
          : undefined;

      // 2. Resolve env vars
      const effectiveEnv = yield* resolveWorktreeEnv(hostRepoDir, {
        agentProviderEnv: provider.env,
        sandboxProviderEnv: resolvedSandbox.env,
        overrides: opts.env,
      });

      // 3. Prompt args substitution (skip when no prompt, or when inline passthrough)
      const substitutedPrompt = yield* substituteInteractivePromptArgs(
        resolved,
        {
          promptArgs: opts.promptArgs,
          hostRepoDir,
          sourceBranch: worktreeInfo.branch,
        },
      );

      // Display intro
      yield* d.intro(opts.name ?? "sandcastle interactive");
      yield* d.summary("Interactive Session", {
        Agent: opts.name ?? provider.name,
        Sandbox: resolvedSandbox.name,
        Branch: worktreeInfo.branch,
      });

      // 4. Start sandbox
      // Temp dirs behind the git mounts, removed once the sandbox is closed.
      const mountsToClean: MountEntry[] = [];
      let handle:
        | BindMountSandboxHandle
        | IsolatedSandboxHandle
        | NoSandboxHandle;
      // Only an isolated sandbox syncs its commits back to the host worktree.
      let applyToHost: NonNullable<SandboxInfo["applyToHost"]> = skipHostSync;

      if (resolvedSandbox.tag === "none") {
        handle = yield* Effect.promise(async () =>
          resolvedSandbox.create({
            worktreePath: worktreeInfo.path,
            env: effectiveEnv,
          }),
        );
      } else if (resolvedSandbox.tag === "isolated") {
        const startResult = yield* d.taskLog("Starting sandbox", () =>
          startIsolatedSandbox({
            provider: resolvedSandbox,
            hostRepoDir: worktreeInfo.path,
            env: effectiveEnv,
            copyPaths: options.copyToWorktree,
            copySourceDir: hostRepoDir,
          }),
        );
        ({ handle } = startResult);
        applyToHost = () => syncOut(worktreeInfo.path, startResult.handle);
      } else {
        const gitMounts = yield* resolveWorktreeGitMounts(
          hostRepoDir,
          worktreeInfo.path,
        );
        mountsToClean.push(...gitMounts);
        const startResult = yield* d.taskLog("Starting sandbox", () =>
          startSandbox({
            provider: resolvedSandbox,
            hostRepoDir,
            env: effectiveEnv,
            worktreeOrRepoPath: worktreeInfo.path,
            gitMounts,
            repoDir: SANDBOX_REPO_DIR,
          }),
        );
        ({ handle } = startResult);
      }

      // Run lifecycle — worktree owns worktree, so no worktree cleanup here
      return yield* Effect.gen(function* () {
        if (!handle.interactiveExec) {
          throw new Error(
            `Sandbox provider does not support interactiveExec. ` +
              `The provider must implement the optional interactiveExec method to use interactive().`,
          );
        }
        const interactiveExecFn = handle.interactiveExec.bind(handle);
        const sandbox = makeSandboxFromHandle(handle);
        const { worktreePath } = handle;

        const lifecycleEffect = withSandboxLifecycle(
          {
            hostRepoDir,
            sandboxRepoDir: worktreePath,
            hooks,
            // merge-to-head: pass `undefined` so the lifecycle records the
            // host's current branch and merges the worktree's commits back into
            // it. branch strategy: pin to the worktree's branch.
            branch: isMergeToHead ? undefined : worktreeInfo.branch,
            hostWorktreePath: worktreeInfo.path,
            applyToHost,
            timeouts: options.timeouts,
            keepSourceBranch: isMergeToHead,
          },
          sandbox,
          (ctx) =>
            Effect.gen(function* () {
              const fullPrompt =
                resolved?.source === "template"
                  ? yield* preprocessPrompt(
                      substitutedPrompt,
                      ctx,
                      options.timeouts?.promptExpansionMs,
                    )
                  : substitutedPrompt;

              const interactiveArgs = buildInteractiveArgs({
                prompt: fullPrompt,
                dangerouslySkipPermissions: resolvedSandbox.tag !== "none",
              });

              const result = yield* raceAbortSignal(
                Effect.promise(async () =>
                  interactiveExecFn(interactiveArgs, {
                    stdin: process.stdin,
                    stdout: process.stdout,
                    stderr: process.stderr,
                    cwd: worktreePath,
                  }),
                ),
                opts.signal,
              );

              return result.exitCode;
            }),
        );

        const lifecycleResult = yield* lifecycleEffect;

        const exitCode = lifecycleResult.result;

        // Summary
        yield* d.summary("Session Complete", {
          Commits: String(lifecycleResult.commits.length),
          Branch: lifecycleResult.branch,
          "Exit code": String(exitCode),
        });

        return {
          commits: lifecycleResult.commits,
          branch: lifecycleResult.branch,
          preservedWorktreePath: undefined,
          exitCode,
        } satisfies InteractiveResult;
      }).pipe(
        // Always close sandbox handle
        Effect.ensuring(
          Effect.promise(async () =>
            handle.close().catch(() => undefined),
          ).pipe(Effect.andThen(removeMountTempDirs(mountsToClean))),
        ),
      );
    });

    try {
      return await runPromise(
        inner.pipe(
          Effect.provide(
            Layer.mergeAll(
              ClackDisplay.layer,
              NodeContext.layer,
              NodeFileSystem.layer,
            ),
          ),
        ),
      );
    } catch (error: unknown) {
      // If the signal was aborted, surface its reason verbatim (no wrapping)
      opts.signal?.throwIfAborted();
      throw error;
    }
  };

  const worktreeRun = async (
    opts: WorktreeRunOptions,
  ): Promise<WorktreeRunResult> => {
    // If signal is already aborted, reject immediately without any setup
    opts.signal?.throwIfAborted();

    const { prompt, promptFile, hooks, agent: provider } = opts;
    const sandboxProvider = opts.sandbox;
    const maxIterations = opts.maxIterations ?? 1;

    validateTimeoutOptions(opts);

    const isResuming =
      opts.resumeSession !== undefined && opts.resumeSession !== "";

    if (isResuming && maxIterations > 1) {
      throw new Error(
        "resumeSession cannot be combined with maxIterations > 1. " +
          "Resume applies to iteration 1 only; multi-iteration resume semantics are not supported.",
      );
    }

    if (isResuming) {
      await assertResumeSessionExists({
        provider,
        sandboxTag: sandboxProvider.tag,
        hostRepoDir,
        resumeSession: opts.resumeSession,
      });
    }

    const inner = Effect.gen(function* () {
      // 1. Resolve prompt
      const resolved = yield* resolvePrompt({ prompt, promptFile });
      const rawPrompt = resolved.text;
      const isInlinePrompt = resolved.source === "inline";

      // 2. Resolve env vars
      const effectiveEnv = yield* resolveWorktreeEnv(hostRepoDir, {
        agentProviderEnv: provider.env,
        sandboxProviderEnv: sandboxProvider.env,
        overrides: opts.env,
      });

      // 3. Prompt args substitution (skipped for inline prompts — passthrough)
      const userArgs = opts.promptArgs ?? {};
      let resolvedPrompt: string;
      if (isInlinePrompt) {
        yield* validateNoArgsWithInlinePrompt(userArgs);
        resolvedPrompt = rawPrompt;
      } else {
        yield* validateNoBuiltInArgOverride(userArgs);
        // TARGET_BRANCH is the host's active branch, matching top-level
        // interactive(): the branch merge-to-head merges back into.
        const currentHostBranch =
          yield* WorktreeManager.getCurrentBranch(hostRepoDir);
        const effectiveArgs = {
          SOURCE_BRANCH: worktreeInfo.branch,
          TARGET_BRANCH: currentHostBranch,
          ...userArgs,
        };
        const builtInArgKeysSet = new Set<string>(BUILT_IN_PROMPT_ARG_KEYS);
        resolvedPrompt = yield* substitutePromptArgs(
          rawPrompt,
          effectiveArgs,
          builtInArgKeysSet,
        );
      }

      // 4. Start sandbox. `mountsToClean` are the temp dirs behind the git
      // mounts, removed once the sandbox is closed.
      const {
        handle,
        sandboxRepoDir,
        gitMounts: mountsToClean,
        hostLink,
      } = yield* startWorktreeRunSandbox(sandboxProvider, {
        hostRepoDir,
        worktreePath: worktreeInfo.path,
        env: effectiveEnv,
        copyPaths: options.copyToWorktree,
      });

      // 5. Resolve logging
      const { resolvedLogging, runDisplayLayer } = resolveWorktreeRunDisplay(
        opts,
        hostRepoDir,
        worktreeInfo.branch,
      );

      // 6. Build a SandboxFactory that reuses the started sandbox
      const runLayer = Layer.mergeAll(
        reuseStartedSandboxLayer(handle, hostLink, {
          hostWorktreePath: worktreeInfo.path,
          sandboxRepoPath: sandboxRepoDir,
        }),
        runDisplayLayer,
        agentStreamEmitterLayer(buildAgentStreamHandler(resolvedLogging)),
      );

      // 7. Run orchestration
      const result = yield* Effect.gen(function* () {
        const display = yield* Display;
        yield* display.intro(opts.name ?? "sandcastle");

        const orchestrateResult = yield* orchestrate({
          hostRepoDir,
          iterations: maxIterations,
          hooks,
          prompt: resolvedPrompt,
          // merge-to-head: pass `undefined` so the lifecycle records the host's
          // current branch and routes through the merge step. branch strategy:
          // pin to the worktree's branch so commits stay there.
          branch: isMergeToHead ? undefined : worktreeInfo.branch,
          provider,
          completionSignal: opts.completionSignal,
          idleTimeoutSeconds: opts.idleTimeoutSeconds,
          completionTimeoutSeconds: opts.completionTimeoutSeconds,
          name: opts.name,
          resumeSession: opts.resumeSession,
          signal: opts.signal,
          skipPromptExpansion: isInlinePrompt,
          timeouts: options.timeouts,
          keepSourceBranch: isMergeToHead,
        });

        const completion = buildCompletionMessage(
          orchestrateResult.completionSignal,
          orchestrateResult.iterations.length,
        );
        yield* display.status(completion.message, completion.severity);

        for (const line of buildContextWindowLines(
          orchestrateResult.iterations,
        )) {
          yield* display.text(line);
        }

        return orchestrateResult;
      }).pipe(
        Effect.provide(runLayer),
        // Always close sandbox handle
        Effect.ensuring(
          Effect.promise(async () =>
            handle.close().catch(() => undefined),
          ).pipe(Effect.andThen(removeMountTempDirs(mountsToClean))),
        ),
      );

      return {
        iterations: result.iterations,
        completionSignal: result.completionSignal,
        stdout: result.stdout,
        commits: result.commits,
        branch: result.branch,
        logFilePath:
          resolvedLogging.type === "file" ? resolvedLogging.path : undefined,
      } satisfies WorktreeRunResult;
    });

    try {
      return await runPromise(
        inner.pipe(
          Effect.provide(
            Layer.mergeAll(
              ClackDisplay.layer,
              NodeContext.layer,
              NodeFileSystem.layer,
            ),
          ),
        ),
      );
    } catch (error: unknown) {
      // If the signal was aborted, surface its reason verbatim (no wrapping)
      opts.signal?.throwIfAborted();
      throw error;
    }
  };

  const worktreeCreateSandbox = async (
    opts: WorktreeCreateSandboxOptions,
  ): Promise<Sandbox> =>
    createSandboxFromWorktree({
      branch: worktreeInfo.branch,
      worktreePath: worktreeInfo.path,
      hostRepoDir,
      sandbox: opts.sandbox,
      hooks: opts.hooks,
      // Isolated sandboxes sync in via git bundle, so the worktree's own
      // copyToWorktree files (often gitignored) must be copied in as well.
      copyToWorktree:
        opts.sandbox.tag === "isolated"
          ? [...(options.copyToWorktree ?? []), ...(opts.copyToWorktree ?? [])]
          : opts.copyToWorktree,
      timeouts: opts.timeouts,
      branchStrategy: options.branchStrategy,
      _test: opts._test,
    });
  return {
    branch: worktreeInfo.branch,
    worktreePath: worktreeInfo.path,
    run: worktreeRun,
    interactive: worktreeInteractive,
    createSandbox: worktreeCreateSandbox,
    close,
    async [Symbol.asyncDispose]() {
      await close();
    },
  };
};
