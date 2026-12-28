import { Console, Context, Effect, Exit, Layer } from "effect";
import { FileSystem } from "@effect/platform";
import { join, resolve } from "node:path";
import type { PlatformError } from "@effect/platform/Error";
import { AgentError, AgentIdleTimeoutError, WorktreeError } from "./errors.js";
import type { SandboxError, SyncError, SyncOutPathError } from "./errors.js";
import type { Timeouts } from "./run.js";
import * as WorktreeManager from "./WorktreeManager.js";
import { copyToWorktree } from "./CopyToWorktree.js";
import { Display } from "./Display.js";
import type { DisplayService } from "./Display.js";
import type {
  SandboxProvider,
  BranchStrategy,
  BindMountSandboxHandle,
} from "./SandboxProvider.js";
import { runHostHooks } from "./SandboxLifecycle.js";
import type { SandboxHooks } from "./SandboxLifecycle.js";
import {
  startBindMountSandbox,
  startIsolatedSandbox,
  startSandbox,
} from "./startSandbox.js";
import { syncOut } from "./syncOut.js";
import { patchGitMountsForWindows, removeMountTempDirs } from "./mountUtils.js";
import { registerShutdown } from "./shutdownRegistry.js";
import { SANDBOX_REPO_DIR } from "./sandboxService.js";
import type { MountEntry, SandboxService } from "./sandboxService.js";

// These live in sandboxService.ts so startSandbox and mountUtils can use them
// without importing this file back (a cycle). Re-exported for existing importers.
export {
  makeSandboxFromHandle,
  SANDBOX_REPO_DIR,
} from "./sandboxService.js";
export type {
  ExecResult,
  MountEntry,
  SandboxService,
} from "./sandboxService.js";

export interface SandboxInfo {
  /** Host-side path to the worktree directory (worktree/branch mode only). */
  readonly hostWorktreePath?: string;
  /** Absolute path to the worktree inside the sandbox, as reported by the provider. */
  readonly sandboxRepoPath: string;
  /** Sync changes from the sandbox to the host worktree (isolated providers only). */
  readonly applyToHost?: () => Effect.Effect<
    void,
    SyncError | SyncOutPathError
  >;
  /** The bind-mount sandbox handle, available when the provider is a bind-mount provider. Used for session capture. */
  readonly bindMountHandle?: BindMountSandboxHandle;
}

export interface WithSandboxResult<A> {
  readonly value: A;
  /** Host path to the preserved worktree, set when the worktree was left behind due to uncommitted changes. */
  readonly preservedWorktreePath?: string;
}

export class SandboxFactory extends Context.Tag(
  "@ai-hero/sandcastle/SandboxFactory",
)<
  SandboxFactory,
  {
    readonly withSandbox: <A, E, R>(
      makeEffect: (
        info: SandboxInfo,
        sandbox: SandboxService,
      ) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<WithSandboxResult<A>, E | SandboxError, R>;
  }
>() {}

/**
 * A SandboxFactory layer that hands every caller the same, already-started
 * sandbox, instead of creating one per call. Used by the `run()` methods of
 * `createSandbox` and `createWorktree` handles.
 */
export const reuseSandboxFactoryLayer = (
  info: SandboxInfo,
  sandbox: SandboxService,
): Layer.Layer<SandboxFactory> =>
  Layer.succeed(SandboxFactory, {
    withSandbox: <A, E, R>(
      makeEffect: (
        info: SandboxInfo,
        sandbox: SandboxService,
      ) => Effect.Effect<A, E, R>,
    ): Effect.Effect<WithSandboxResult<A>, E, R> =>
      makeEffect(info, sandbox).pipe(
        Effect.map((value) => ({ value, preservedWorktreePath: undefined })),
      ),
  });

export class SandboxConfig extends Context.Tag(
  "@ai-hero/sandcastle/SandboxFactory/SandboxConfig",
)<
  SandboxConfig,
  {
    readonly env: Record<string, string>;
    readonly hostRepoDir: string;
    /** Paths relative to the host repo root to copy into the worktree before sandbox start. */
    readonly copyToWorktree?: string[];
    /** When specified, the run name is included in the auto-generated branch and worktree names. */
    readonly name?: string;
    /**
     * merge-to-head only: the temp branch name the caller already generated and
     * showed to the user (log filename, banner, `{{SOURCE_BRANCH}}`). The
     * worktree is created on exactly this branch instead of a fresh one.
     */
    readonly tempBranch?: string;
    /** Sandbox provider — delegates sandbox lifecycle to the provider. */
    readonly sandboxProvider: SandboxProvider;
    /** Branch strategy — controls how the agent's changes relate to branches. */
    readonly branchStrategy: BranchStrategy;
    /** Lifecycle hooks grouped by execution location (host or sandbox). */
    readonly hooks?: SandboxHooks;
    /** AbortSignal threaded to lifecycle hooks so they can cooperatively cancel. */
    readonly signal?: AbortSignal;
    /** Override default timeouts for built-in lifecycle steps. */
    readonly timeouts?: Timeouts;
  }
>() {}

/** A notice about a preserved worktree, with review and cleanup instructions. */
const worktreePreservedLines = (
  worktreePath: string,
  reason: string,
): readonly string[] => [
  reason,
  `  To review: cd ${worktreePath}`,
  `  To clean up: git worktree remove --force ${worktreePath}`,
];

/**
 * Report a preserved worktree through Display, so it reaches the log file
 * when the run logs to one, not only the terminal (#931).
 */
const reportWorktreePreserved = (
  display: DisplayService,
  worktreePath: string,
  reason: string,
): Effect.Effect<void> =>
  display.status(
    worktreePreservedLines(worktreePath, reason).join("\n"),
    "warn",
  );

/**
 * Print a preserved-worktree notice to stderr. Only for a SIGINT/SIGTERM
 * shutdown, where the process exits before an Effect could write it.
 */
const printWorktreePreservedMessage = (
  worktreePath: string,
  reason: string,
): void => {
  const [first, ...rest] = worktreePreservedLines(worktreePath, reason);
  console.error(`\n${first}`);
  for (const line of rest) {
    console.error(line);
  }
};

/**
 * After a merge-to-head worktree is removed, delete its temp branch unless it
 * holds commits found on no other branch. Those are kept (with a message on
 * how to merge or discard them) so a failed run never loses an agent's work.
 */
const cleanupTempBranch = (
  hostRepoDir: string,
  tempBranch: string,
): Effect.Effect<void> =>
  WorktreeManager.deleteTempBranchIfUnused(hostRepoDir, tempBranch).pipe(
    Effect.tap(({ unmergedCommits }) => {
      if (unmergedCommits === 0) {
        return Effect.void;
      }
      const s = unmergedCommits === 1 ? "" : "s";
      return Effect.all([
        Console.error(
          `\nTemporary branch '${tempBranch}' kept: it has ${unmergedCommits} commit${s} not on any other branch.`,
        ),
        Console.error(`  To merge: git merge ${tempBranch}`),
        Console.error(`  To discard: git branch -D ${tempBranch}`),
      ]);
    }),
    Effect.asVoid,
    Effect.catchAll(() => Effect.void),
  );

/**
 * Remove a clean worktree, then a merge-to-head temp branch. A worktree git
 * fails to remove is kept and its path returned, rather than failing the
 * release, which would discard the run's result or replace its error (#1048).
 */
const removeWorktree = (
  worktreePath: string,
  exit: Exit.Exit<unknown, unknown>,
  options: {
    readonly display: DisplayService;
    readonly temp:
      | { readonly hostRepoDir: string; readonly branch: string }
      | undefined;
  },
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> => {
  const { display, temp } = options;
  return WorktreeManager.remove(worktreePath).pipe(
    Effect.andThen(
      Exit.isSuccess(exit)
        ? Effect.void
        : Console.error(`\nWorktree removed (no uncommitted changes)`),
    ),
    Effect.andThen(
      temp ? cleanupTempBranch(temp.hostRepoDir, temp.branch) : Effect.void,
    ),
    Effect.as<string | undefined>(undefined),
    Effect.catchAll((e) =>
      reportWorktreePreserved(
        display,
        worktreePath,
        `Could not remove the worktree (${e.message}); preserved at ${worktreePath}`,
      ).pipe(Effect.as(worktreePath)),
    ),
  );
};

/**
 * Check for uncommitted changes and either preserve or remove the worktree.
 * Returns the preserved path if preserved, undefined if removed. A worktree
 * git fails to remove is preserved too (see removeWorktree).
 *
 * `temp` is set for merge-to-head: once the worktree is removed, the
 * temp branch is deleted too unless it holds unmerged commits.
 */
const cleanupWorktree = (
  worktreePath: string,
  exit: Exit.Exit<unknown, unknown>,
  options: {
    readonly display: DisplayService;
    readonly signal: AbortSignal | undefined;
    readonly temp:
      | { readonly hostRepoDir: string; readonly branch: string }
      | undefined;
  },
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> => {
  const { display, signal, temp } = options;
  // An interrupted run keeps its worktree, clean or dirty, so the caller can
  // inspect it (ADR-0004). An abort after a successful run is a no-op.
  if (!Exit.isSuccess(exit) && signal?.aborted === true) {
    return reportWorktreePreserved(
      display,
      worktreePath,
      `Worktree preserved at ${worktreePath}`,
    ).pipe(Effect.as(worktreePath));
  }
  return WorktreeManager.checkWorktreeChanges(worktreePath).pipe(
    Effect.flatMap((changes) => {
      // checkWorktreeChanges has already warned that it kept this worktree.
      if (changes === "unknown") {
        return Effect.succeed(worktreePath);
      }
      if (changes === "dirty") {
        return reportWorktreePreserved(
          display,
          worktreePath,
          Exit.isSuccess(exit)
            ? `Run succeeded but worktree has uncommitted changes at ${worktreePath}`
            : `Worktree preserved at ${worktreePath}`,
        ).pipe(Effect.as(worktreePath));
      }
      return removeWorktree(worktreePath, exit, { display, temp });
    }),
  );
};

/** The captured-session fields of an agent failure, for rebuilding it. */
const sessionFieldsOf = (
  e: AgentError | AgentIdleTimeoutError,
): { sessionId?: string; sessionFilePath?: string } => ({
  ...(e.sessionId === undefined ? {} : { sessionId: e.sessionId }),
  ...(e.sessionFilePath === undefined
    ? {}
    : { sessionFilePath: e.sessionFilePath }),
});

/**
 * Attach the preserved worktree path to AgentIdleTimeoutError and AgentError so
 * programmatic callers can build on top of the preserved worktree.
 */
const attachPreservedPath = <E>(
  path: string | undefined,
  e: E | SandboxError,
): E | SandboxError => {
  if (path !== undefined) {
    if (e instanceof AgentIdleTimeoutError) {
      return new AgentIdleTimeoutError({
        message: e.message,
        timeoutMs: e.timeoutMs,
        preservedWorktreePath: path,
        ...sessionFieldsOf(e),
      });
    }
    if (e instanceof AgentError) {
      return new AgentError({
        message: e.message,
        preservedWorktreePath: path,
        ...(e.commits === undefined ? {} : { commits: e.commits }),
        ...sessionFieldsOf(e),
      });
    }
  }
  return e;
};

/**
 * Resolves the git-related mounts needed for the sandbox.
 * Handles both normal repos (where .git is a directory) and worktrees
 * (where .git is a file pointing to the parent repo's .git/worktrees/<name>).
 */
export const resolveGitMounts = (
  gitPath: string,
): Effect.Effect<MountEntry[], PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const stat = yield* fs.stat(gitPath);
    if (stat.type === "Directory") {
      return [{ hostPath: gitPath, sandboxPath: gitPath }];
    }
    // Worktree: .git is a file with "gitdir: <path>"
    const content = (yield* fs.readFileString(gitPath)).trim();
    const gitdirPath = /^gitdir:\s*(?<gitdir>.+)$/u.exec(content)?.groups?.[
      "gitdir"
    ];
    if (gitdirPath === undefined) {
      // Unrecognized format — fall back to mounting the file as-is
      return [{ hostPath: gitPath, sandboxPath: gitPath }];
    }
    // gitdirPath is like /path/to/repo/.git/worktrees/<name>
    // Mount both the .git file and the parent .git directory
    const parentGitDir = resolve(gitdirPath, "..", "..");
    return [
      { hostPath: gitPath, sandboxPath: gitPath },
      { hostPath: parentGitDir, sandboxPath: parentGitDir },
    ];
  });

/**
 * The git mounts for a sandbox on a new worktree of the repo at `hostRepoDir`:
 * the repo's `.git` dir. When `hostRepoDir` is itself a linked worktree, its
 * own `.git` pointer file is left out. The sandbox never reads it (the new
 * worktree has its own), and on Windows its mount would keep a drive-letter
 * sandbox path, which Docker rejects ("too many colons").
 */
export const resolveNewWorktreeGitMounts = (
  hostRepoDir: string,
): Effect.Effect<MountEntry[], PlatformError, FileSystem.FileSystem> => {
  const gitPath = join(hostRepoDir, ".git");
  return resolveGitMounts(gitPath).pipe(
    Effect.map((mounts) => {
      const gitDirs = mounts.filter((m) => m.hostPath !== gitPath);
      // A `.git` file with no `gitdir:` line resolves to itself: keep it.
      return gitDirs.length > 0 ? gitDirs : mounts;
    }),
  );
};

/**
 * The git mounts for a head-strategy sandbox on the repo at `hostRepoDir`.
 * The repo mount already carries its `.git`, so it is not mounted again at
 * its host path: the same dir at two paths hangs Claude Code at startup on
 * Docker 29.4.3 (#868). When the repo is a linked worktree, the main repo's
 * `.git`, which its `.git` file points at by host path, is still mounted.
 */
export const resolveHeadGitMounts = (
  hostRepoDir: string,
): Effect.Effect<MountEntry[], PlatformError, FileSystem.FileSystem> => {
  const gitPath = join(hostRepoDir, ".git");
  return resolveGitMounts(gitPath).pipe(
    Effect.map((mounts) => mounts.filter((m) => m.hostPath !== gitPath)),
  );
};

export const WorktreeDockerSandboxFactory = {
  layer: Layer.effect(
    SandboxFactory,
    Effect.gen(function* () {
      const {
        env,
        hostRepoDir,
        copyToWorktree: copyPaths,
        name,
        tempBranch,
        sandboxProvider,
        branchStrategy,
        hooks,
        signal,
        timeouts,
      } = yield* SandboxConfig;

      const onWorktreeReady = hooks?.host?.onWorktreeReady ?? [];
      const isHeadMode = branchStrategy.type === "head";
      const branch =
        branchStrategy.type === "branch" ? branchStrategy.branch : undefined;
      const baseBranch =
        branchStrategy.type === "branch"
          ? branchStrategy.baseBranch
          : undefined;
      const fileSystem = yield* FileSystem.FileSystem;
      const display = yield* Display;

      /** merge-to-head only: the temp branch to delete with the worktree. */
      const tempBranchOf = (worktreeInfo: { readonly branch: string }) =>
        branch === undefined
          ? { hostRepoDir, branch: worktreeInfo.branch }
          : undefined;

      const timeoutMs = timeouts?.worktreeCreationMs;
      /** Prune stale worktrees (best-effort), then create a fresh one. */
      const pruneAndCreate = () =>
        WorktreeManager.pruneStale(hostRepoDir, { timeoutMs }).pipe(
          Effect.catchAll((e) =>
            Console.error(
              "[sandcastle] Warning: failed to prune stale worktrees:",
              e.message,
            ),
          ),
          Effect.andThen(
            branch !== undefined && branch !== ""
              ? WorktreeManager.create(hostRepoDir, {
                  branch,
                  baseBranch,
                  timeoutMs,
                })
              : WorktreeManager.create(hostRepoDir, {
                  name,
                  tempBranch,
                  timeoutMs,
                }),
          ),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          // A SIGINT/SIGTERM exits the process before the release below runs,
          // so the worktree stays on disk. Say where it is, as createSandbox()
          // does, instead of leaving it behind silently.
          Effect.map((info) => ({
            ...info,
            unregisterShutdown: registerShutdown(() => {
              printWorktreePreservedMessage(
                info.path,
                `Worktree preserved at ${info.path}`,
              );
            }),
          })),
        );

      /**
       * Copy files into the worktree, run the host's onWorktreeReady hooks,
       * then resolve the git mounts, patched for Windows worktrees (ADR-0006).
       */
      const prepareWorktree = (worktreePath: string) =>
        (copyPaths && copyPaths.length > 0
          ? display.spinner(
              "Copying to worktree",
              copyToWorktree(
                copyPaths,
                hostRepoDir,
                worktreePath,
                timeouts?.copyToWorktreeMs,
              ),
            )
          : Effect.void
        ).pipe(
          Effect.andThen(
            onWorktreeReady.length > 0
              ? runHostHooks(onWorktreeReady, worktreePath, signal)
              : Effect.void,
          ),
          Effect.andThen(
            resolveNewWorktreeGitMounts(hostRepoDir).pipe(
              Effect.provideService(FileSystem.FileSystem, fileSystem),
              Effect.mapError(
                (e) =>
                  new WorktreeError({
                    message: `Failed to resolve git mounts: ${String(e)}`,
                  }),
              ),
            ),
          ),
          Effect.flatMap((gitMounts) =>
            patchGitMountsForWindows(gitMounts, worktreePath, SANDBOX_REPO_DIR),
          ),
        );

      /** Release: remove or preserve the worktree (see cleanupWorktree). */
      const releaseWorktree = (
        worktreeInfo: {
          path: string;
          branch: string;
          unregisterShutdown: () => void;
        },
        exit: Exit.Exit<unknown, unknown>,
      ) =>
        Effect.sync(worktreeInfo.unregisterShutdown).pipe(
          Effect.andThen(
            cleanupWorktree(worktreeInfo.path, exit, {
              display,
              signal,
              temp: tempBranchOf(worktreeInfo),
            }),
          ),
          // Removed or kept, the worktree is free for another run now.
          Effect.ensuring(WorktreeManager.release(worktreeInfo.path)),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
        );

      return {
        withSandbox: <A, E, R>(
          makeEffect: (
            info: SandboxInfo,
            sandbox: SandboxService,
          ) => Effect.Effect<A, E, R>,
        ): Effect.Effect<WithSandboxResult<A>, E | SandboxError, R> => {
          // No-sandbox providers: run directly on the host, no container or mounts.
          if (sandboxProvider.tag === "none") {
            let preservedPath: string | undefined;

            // Head mode: use hostRepoDir directly, no worktree.
            if (isHeadMode) {
              return (
                onWorktreeReady.length > 0
                  ? runHostHooks(onWorktreeReady, hostRepoDir, signal)
                  : Effect.void
              ).pipe(
                Effect.andThen(
                  Effect.acquireUseRelease(
                    startSandbox({
                      provider: sandboxProvider,
                      hostRepoDir,
                      env,
                      worktreeOrRepoPath: hostRepoDir,
                    }),
                    ({ sandbox, worktreePath }) =>
                      makeEffect(
                        {
                          hostWorktreePath: hostRepoDir,
                          sandboxRepoPath: worktreePath,
                        },
                        sandbox,
                      ) as Effect.Effect<A, E | SandboxError, R>,
                    ({ handle }) =>
                      Effect.tryPromise({
                        try: () => handle.close(),
                        catch: () => undefined,
                      }).pipe(Effect.orDie),
                  ).pipe(
                    Effect.map((value) => ({
                      value,
                      preservedWorktreePath: undefined,
                    })),
                  ),
                ),
              );
            }

            // Worktree mode (merge-to-head or explicit branch).
            // Nested so the worktree is always cleaned up (outer release) even
            // when copying, hooks, or sandbox start fail. The provider handle is
            // closed by the inner release, which only runs once it exists.
            return Effect.acquireUseRelease(
              pruneAndCreate(),
              (worktreeInfo) =>
                (copyPaths && copyPaths.length > 0
                  ? display.spinner(
                      "Copying to worktree",
                      copyToWorktree(
                        copyPaths,
                        hostRepoDir,
                        worktreeInfo.path,
                        timeouts?.copyToWorktreeMs,
                      ),
                    )
                  : Effect.void
                ).pipe(
                  Effect.andThen(
                    onWorktreeReady.length > 0
                      ? runHostHooks(onWorktreeReady, worktreeInfo.path, signal)
                      : Effect.void,
                  ),
                  Effect.andThen(
                    Effect.acquireUseRelease(
                      startSandbox({
                        provider: sandboxProvider,
                        hostRepoDir,
                        env,
                        worktreeOrRepoPath: worktreeInfo.path,
                      }),
                      ({ sandbox, worktreePath }) =>
                        makeEffect(
                          {
                            hostWorktreePath: worktreeInfo.path,
                            sandboxRepoPath: worktreePath,
                          },
                          sandbox,
                        ),
                      ({ handle }) =>
                        Effect.tryPromise({
                          try: () => handle.close(),
                          catch: () => undefined,
                        }).pipe(Effect.orDie),
                    ),
                  ),
                ) as Effect.Effect<A, E | SandboxError, R>,
              (worktreeInfo, exit) =>
                releaseWorktree(worktreeInfo, exit).pipe(
                  Effect.tap((p) => {
                    preservedPath = p;
                  }),
                  Effect.asVoid,
                ),
            ).pipe(
              Effect.map((value) => ({
                value,
                preservedWorktreePath: preservedPath,
              })),
              Effect.mapError((e: E | SandboxError) =>
                attachPreservedPath(preservedPath, e),
              ),
            );
          }

          // Isolated providers: create worktree, sync via git bundle
          if (sandboxProvider.tag === "isolated") {
            let preservedPath: string | undefined;

            // Nested so the worktree is always cleaned up (outer release) even
            // when hooks or sandbox start fail. The provider handle is closed by
            // the inner release, which only runs once it exists.
            return Effect.acquireUseRelease(
              pruneAndCreate(),
              (worktreeInfo) =>
                (onWorktreeReady.length > 0
                  ? runHostHooks(onWorktreeReady, worktreeInfo.path, signal)
                  : Effect.void
                ).pipe(
                  Effect.andThen(
                    Effect.acquireUseRelease(
                      startIsolatedSandbox({
                        provider: sandboxProvider,
                        hostRepoDir: worktreeInfo.path,
                        env,
                        copyPaths,
                        copySourceDir: hostRepoDir,
                      }),
                      ({ sandbox, worktreePath, handle }) =>
                        makeEffect(
                          {
                            hostWorktreePath: worktreeInfo.path,
                            sandboxRepoPath: worktreePath,
                            applyToHost: () =>
                              syncOut(worktreeInfo.path, handle),
                          },
                          sandbox,
                        ),
                      ({ handle }) =>
                        Effect.tryPromise({
                          try: () => handle.close(),
                          catch: () => undefined,
                        }).pipe(Effect.orDie),
                    ),
                  ),
                ) as Effect.Effect<A, E | SandboxError, R>,
              (worktreeInfo, exit) =>
                releaseWorktree(worktreeInfo, exit).pipe(
                  Effect.tap((p) => {
                    preservedPath = p;
                  }),
                  Effect.asVoid,
                ),
            ).pipe(
              Effect.map((value) => ({
                value,
                preservedWorktreePath: preservedPath,
              })),
              Effect.mapError((e: E | SandboxError) =>
                attachPreservedPath(preservedPath, e),
              ),
            );
          }

          if (isHeadMode) {
            // Head mode: bind-mount host directory directly, no worktree
            return (
              onWorktreeReady.length > 0
                ? runHostHooks(onWorktreeReady, hostRepoDir, signal)
                : Effect.void
            ).pipe(
              Effect.andThen(resolveHeadGitMounts(hostRepoDir)),
              Effect.provideService(FileSystem.FileSystem, fileSystem),
              Effect.mapError(
                (e) =>
                  new WorktreeError({
                    message: `Failed to resolve git mounts: ${String(e)}`,
                  }) as E | SandboxError,
              ),
              Effect.flatMap((gitMounts) =>
                // Patch git mounts for Windows worktree compatibility (ADR-0006)
                patchGitMountsForWindows(
                  gitMounts,
                  hostRepoDir,
                  SANDBOX_REPO_DIR,
                ),
              ),
              Effect.flatMap((gitMounts) =>
                Effect.acquireUseRelease(
                  startBindMountSandbox({
                    provider: sandboxProvider,
                    hostRepoDir,
                    env,
                    worktreeOrRepoPath: hostRepoDir,
                    gitMounts,
                    repoDir: SANDBOX_REPO_DIR,
                  }),
                  // Use
                  ({ sandbox, worktreePath, handle }) =>
                    makeEffect(
                      {
                        hostWorktreePath: hostRepoDir,
                        sandboxRepoPath: worktreePath,
                        bindMountHandle: handle,
                      },
                      sandbox,
                    ) as Effect.Effect<A, E | SandboxError, R>,
                  // Release
                  ({ handle }) =>
                    Effect.tryPromise({
                      try: () => handle.close(),
                      catch: () => undefined,
                    }).pipe(Effect.orDie),
                ).pipe(
                  Effect.ensuring(removeMountTempDirs(gitMounts)),
                  Effect.map((value) => ({
                    value,
                    preservedWorktreePath: undefined,
                  })),
                ),
              ),
            );
          }

          // Worktree mode (merge-to-head or explicit branch)
          // Populated by the release phase when a worktree is preserved on failure,
          // so we can attach the path to recognized error types before they propagate.
          let preservedWorktreePath: string | undefined;

          // Worktree creation and sandbox start are nested so the worktree is
          // always cleaned up (outer release) even when a later step — copying,
          // hooks, or sandbox start — fails. The provider handle is closed by the
          // inner release, which only runs once the handle exists.
          return Effect.acquireUseRelease(
            // Acquire: prune stale worktrees (best-effort), then create the worktree.
            pruneAndCreate(),
            // Use: copy files, run host hooks, resolve+patch git mounts, then start
            // the sandbox under a nested acquireUseRelease.
            (worktreeInfo) =>
              prepareWorktree(worktreeInfo.path).pipe(
                Effect.flatMap((gitMounts) =>
                  Effect.acquireUseRelease(
                    // sandboxProvider is guaranteed bind-mount here
                    // (isolated providers return early above)
                    startBindMountSandbox({
                      provider: sandboxProvider,
                      hostRepoDir,
                      env,
                      worktreeOrRepoPath: worktreeInfo.path,
                      gitMounts,
                      repoDir: SANDBOX_REPO_DIR,
                    }),
                    ({ sandbox, worktreePath, handle }) =>
                      makeEffect(
                        {
                          hostWorktreePath: worktreeInfo.path,
                          sandboxRepoPath: worktreePath,
                          bindMountHandle: handle,
                        },
                        sandbox,
                      ),
                    ({ handle }) =>
                      Effect.tryPromise({
                        try: () => handle.close(),
                        catch: () => undefined,
                      }).pipe(Effect.orDie),
                  ).pipe(Effect.ensuring(removeMountTempDirs(gitMounts))),
                ),
              ) as Effect.Effect<A, E | SandboxError, R>,
            // Release: remove or preserve the worktree based on dirty state.
            (worktreeInfo, exit) =>
              releaseWorktree(worktreeInfo, exit).pipe(
                Effect.tap((p) => {
                  preservedWorktreePath = p;
                }),
                Effect.asVoid,
              ),
          ).pipe(
            Effect.map((value) => ({
              value,
              preservedWorktreePath,
            })),
            Effect.mapError((e: E | SandboxError) =>
              attachPreservedPath(preservedWorktreePath, e),
            ),
          );
        },
      };
    }),
  ),
};
