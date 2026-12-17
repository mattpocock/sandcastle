/**
 * The single choke point for running `git` on the host.
 *
 * Bind-mount sandbox providers share the host repo's `.git` with the sandbox,
 * so a sandboxed agent can write repository config, hooks and the worktree's
 * `.git` pointer. Several config keys name a program for git to run, so an
 * unguarded host-side `git status` would run whatever the agent put there,
 * outside the sandbox. Every host-side git call in `src/` goes through
 * `hostGit()` (`npm run lint` fails otherwise: `ratchet/raw-git-spawn`), which:
 *
 * 1. Checks the working directory's `.git` before running anything: a linked
 *    worktree's `.git` file must lead to `<common dir>/worktrees/<name>`, its
 *    `commondir` back to that common dir, and a worktree under
 *    `.sandcastle/worktrees/` must belong to the repo it sits in. The
 *    validated paths are then pinned with `GIT_DIR`, `GIT_COMMON_DIR` and
 *    `GIT_WORK_TREE`, so git never re-reads the pointer files.
 * 2. Overrides the config keys that run a program, through `GIT_CONFIG_*`
 *    environment variables, which beat every config file. The value kept is
 *    the one from system or global config (or the caller's own environment),
 *    never the repository's; without one, a value that runs nothing. That
 *    includes config-defined hooks (`hook.<name>.command`, git 2.54+), and
 *    the config in every file the repository includes, under any condition
 *    (`hostGitIncludes.ts`): a child git may read it in another context.
 * 3. Chooses which programs git may run without the repository's say:
 *    `PATH` loses relative entries and entries inside the repo (so a planted
 *    `git`, `ssh` or remote helper is never found), `git` itself is spawned
 *    by absolute path, and `GIT_ALLOW_PROTOCOL` limits transports to
 *    `file:git:http:https:ssh` unless the caller's environment sets it.
 * 4. Spawns `git` with an argv (no shell) in the C locale, with terminal
 *    prompts off.
 *
 * Git is left running when the caller is interrupted, unless the caller gives
 * it a time limit (`killAfterMs`, for commands safe to stop, like a fetch).
 */

import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { Duration, Effect, Option } from "effect";
import { HostGitError } from "./errors.js";
import type { Env } from "./hostGitConfig.js";
import { hardeningOverrides, withConfigOverrides } from "./hostGitConfig.js";
import { resolveGitDirPins } from "./hostGitDir.js";
import { parseConfigList } from "./hostGitEntries.js";
import { repoIncludedEntries } from "./hostGitIncludes.js";
import { watchProcessTree } from "./sandboxes/hostProcessTree.js";
import {
  findGit,
  pathOf,
  repoRoots,
  withTrustedPrograms,
} from "./hostGitPath.js";

/** Options for {@link hostGit}. */
export interface HostGitOptions {
  /** Extra environment variables for git, on top of `process.env`. */
  readonly env?: Readonly<Record<string, string>>;
  /** Written to git's stdin, which is otherwise closed straight away. */
  readonly input?: string;
  /**
   * Kill git, and every process it started (a remote helper, `ssh`), and
   * fail, when it has not finished after this many milliseconds or the
   * caller is interrupted. Only for commands safe to stop half-way, like a
   * fetch: by default git is left to finish (see `spawnGit`).
   */
  readonly killAfterMs?: number;
}

/** What a successful host git call printed. */
export interface HostGitOutput {
  readonly stdout: string;
  readonly stderr: string;
}

const MAX_BUFFER = 10 * 1024 * 1024;

interface SpawnOptions {
  readonly git: string;
  readonly cwd: string;
  readonly env: Env;
  readonly input?: string;
  readonly killAfterMs?: number;
}

const ignoreStdinError = (): undefined => undefined;

/** Runs git with exactly `env`. */
const spawnGit = (
  args: readonly string[],
  { git, cwd, env, input = "" }: SpawnOptions,
): Effect.Effect<HostGitOutput, HostGitError> =>
  Effect.async((resume) => {
    const child = execFile(
      git,
      [...args],
      { cwd, env, maxBuffer: MAX_BUFFER, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          resume(
            Effect.fail(
              new HostGitError({
                message: stderr.trim() || error.message,
                args,
                stdout,
                stderr,
              }),
            ),
          );
          return;
        }
        resume(Effect.succeed({ stdout, stderr }));
      },
    );
    // Not killed on interruption: a git command stopped half-way (a merge,
    // `git am`) could leave the host repo locked or half-updated.
    // Git may exit without reading stdin; the EPIPE that follows is harmless,
    // but unhandled it would crash the process.
    child.stdin?.on("error", ignoreStdinError);
    child.stdin?.end(input);
  });

/** A git started by {@link spawnKillableGit}, and what it has printed so far. */
interface KillableGit {
  readonly tree: ReturnType<typeof watchProcessTree>;
  readonly output: { stdout: string; stderr: string };
  /** Settles with git's exit code once it has exited, or its spawn error. */
  readonly exited: Promise<number | null | Error>;
  readonly state: { done: boolean };
}

/** Starts git in its own process group (on POSIX), collecting its output. */
const startKillableGit = (
  args: readonly string[],
  { git, cwd, env, input = "" }: SpawnOptions,
): KillableGit => {
  const child = spawn(git, [...args], {
    cwd,
    env,
    detached: process.platform !== "win32",
  });
  const tree = watchProcessTree(child);
  const output = { stdout: "", stderr: "" };
  const state = { done: false };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output.stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    output.stderr += chunk;
  });
  const exited = once(child, "close").then(
    ([code]: unknown[]) => (typeof code === "number" ? code : null),
    (error: unknown) =>
      error instanceof Error ? error : new Error(String(error)),
  );
  void exited.finally(() => {
    state.done = true;
    tree.settled();
  });
  child.stdin.on("error", ignoreStdinError);
  child.stdin.end(input);
  return { tree, output, exited, state };
};

/** Waits for a {@link KillableGit} to exit, failing as {@link spawnGit} does. */
const awaitKillableGit = (
  args: readonly string[],
  git: string,
  started: KillableGit,
): Effect.Effect<HostGitOutput, HostGitError> =>
  Effect.promise(() => started.exited).pipe(
    Effect.flatMap((result) => {
      const { output } = started;
      if (result === 0) {
        return Effect.succeed({ ...output });
      }
      const reason =
        result instanceof Error
          ? result.message
          : output.stderr.trim() ||
            `Command failed: ${git} ${args.join(" ")} (exit ${result})`;
      return Effect.fail(
        new HostGitError({ message: reason, args, ...output }),
      );
    }),
  );

/**
 * {@link spawnGit} for a command that is safe to stop: once `killAfterMs`
 * has passed, or on interruption, git and every process it started (a
 * remote helper, `ssh`) is killed, and the call fails.
 */
const spawnKillableGit = (
  args: readonly string[],
  options: SpawnOptions,
  killAfterMs: number,
): Effect.Effect<HostGitOutput, HostGitError> =>
  Effect.acquireUseRelease(
    Effect.sync(() => startKillableGit(args, options)),
    (started) =>
      awaitKillableGit(args, options.git, started).pipe(
        Effect.timeoutFail({
          duration: Duration.millis(killAfterMs),
          onTimeout: () =>
            new HostGitError({
              message: `git ${args.join(" ")} did not finish within ${killAfterMs}ms, so it was stopped`,
              args,
              ...started.output,
            }),
        }),
      ),
    (started) =>
      started.state.done ? Effect.void : Effect.promise(started.tree.kill),
  );

/** {@link spawnKillableGit} when given `killAfterMs`, else {@link spawnGit}. */
const runGit = (
  args: readonly string[],
  options: SpawnOptions,
): Effect.Effect<HostGitOutput, HostGitError> =>
  options.killAfterMs === undefined
    ? spawnGit(args, options)
    : spawnKillableGit(args, options, options.killAfterMs);

/**
 * Run `git <args>` on the host in `cwd`, hardened against code execution
 * through repository-controlled config, hooks and `.git` pointers (see the
 * module comment). Succeeds with stdout and stderr; fails with
 * `HostGitError` when `cwd`'s `.git` is not where it should be, or when git
 * exits non-zero.
 */
export const hostGitOutput = (
  args: readonly string[],
  cwd: string,
  options?: HostGitOptions,
): Effect.Effect<HostGitOutput, HostGitError> =>
  Effect.gen(function* () {
    const pins = yield* resolveGitDirPins(cwd, args);
    const env = yield* withTrustedPrograms(
      {
        ...process.env,
        ...options?.env,
        ...pins,
        // Several callers match git's messages; under a localized locale they
        // would silently stop matching (issue #595).
        LC_ALL: "C",
        GIT_TERMINAL_PROMPT: "0",
      },
      repoRoots(cwd, pins["GIT_COMMON_DIR"]),
    );
    const found = yield* findGit(pathOf(env), env);
    if (Option.isNone(found)) {
      return yield* new HostGitError({
        message: "git was not found on PATH (outside the repository)",
        args,
        stdout: "",
        stderr: "",
      });
    }
    const git = found.value;
    const listConfig = (flags: readonly string[]): Effect.Effect<string> =>
      spawnGit(["config", ...flags, "--list", "-z"], { git, cwd, env }).pipe(
        Effect.map((o) => o.stdout),
        Effect.orElseSucceed(() => ""),
      );
    const listed = parseConfigList(
      yield* listConfig(["--show-scope", "--show-origin"]),
    );
    const included = yield* repoIncludedEntries(listed, {
      cwd,
      env,
      listFile: (file) => listConfig(["--file", file, "--no-includes"]),
    });
    const overrides = hardeningOverrides([...listed, ...included]);
    return yield* runGit(args, {
      git,
      cwd,
      ...options,
      env: withConfigOverrides(env, overrides),
    });
  });

/** {@link hostGitOutput}, succeeding with stdout only. */
export const hostGit = (
  args: readonly string[],
  cwd: string,
  options?: HostGitOptions,
): Effect.Effect<string, HostGitError> =>
  hostGitOutput(args, cwd, options).pipe(Effect.map((o) => o.stdout));
