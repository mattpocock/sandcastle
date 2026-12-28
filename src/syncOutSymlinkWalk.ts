/**
 * Component-by-component symlink target validation for sync-out patches.
 * See `syncOutPatchSymlinks.ts`.
 */

import { Effect, Option } from "effect";
import type { SyncOutPathError } from "./errors.js";
import { isAbsoluteAnywhere, isGitSegment, refusal } from "./syncOutRefusal.js";

const MAX_SYMLINK_DEPTH = 40;

/** The symlink target at a path: what a patch made, or what the host has. */
export type SymlinkLookup = (
  relPath: string,
) => Effect.Effect<Option.Option<string>>;

/** Splits a worktree-relative path on `/` or `\`, dropping empty and `.` segments. */
export const splitRel = (raw: string): string[] =>
  raw
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".");

/** Normalises a worktree-relative path for lookup keys. */
export const normalizeRelPath = (raw: string): string =>
  splitRel(raw).join("/");

const validateTargetText = (
  linkPath: string,
  target: string,
): Effect.Effect<string[], SyncOutPathError> => {
  if (target === "" || target.includes("\0")) {
    return Effect.fail(refusal(linkPath, "it is a symlink with no target"));
  }
  if (isAbsoluteAnywhere(target)) {
    return Effect.fail(refusal(linkPath, `it is a symlink to ${target}`));
  }
  return Effect.succeed(splitRel(target));
};

const validateLinkSegments = (
  linkPath: string,
): Effect.Effect<string[], SyncOutPathError> => {
  if (linkPath === "" || linkPath.includes("\0")) {
    return Effect.fail(refusal(linkPath, "a symlink with an invalid path"));
  }
  if (isAbsoluteAnywhere(linkPath)) {
    return Effect.fail(refusal(linkPath, "a symlink with an absolute path"));
  }
  const segments = splitRel(linkPath);
  if (segments.length === 0) {
    return Effect.fail(refusal(linkPath, "a symlink with an empty path"));
  }
  if (segments.includes("..")) {
    return Effect.fail(refusal(linkPath, "a symlink path with '..'"));
  }
  if (segments.some((segment) => isGitSegment(segment))) {
    return Effect.fail(refusal(linkPath, "a symlink inside .git"));
  }
  return Effect.succeed(segments);
};

interface WalkContext {
  readonly linkPath: string;
  readonly target: string;
  readonly symlinkAt: SymlinkLookup;
  expansions: number;
}

interface WalkState {
  readonly current: string[];
  readonly queue: string[];
  readonly ctx: WalkContext;
}

const stepSegment = (
  state: WalkState,
  segment: string,
): Effect.Effect<void, SyncOutPathError> => {
  const { current, queue, ctx } = state;
  return Effect.gen(function* () {
    if (segment === "..") {
      if (current.length === 0) {
        return yield* refusal(
          ctx.linkPath,
          `it is a symlink to ${ctx.target}, outside the worktree`,
        );
      }
      current.pop();
      return;
    }
    if (isGitSegment(segment)) {
      return yield* refusal(
        ctx.linkPath,
        `it is a symlink to ${ctx.target}, in .git`,
      );
    }
    const next = yield* ctx.symlinkAt([...current, segment].join("/"));
    if (Option.isNone(next)) {
      current.push(segment);
      return;
    }
    ctx.expansions++;
    if (ctx.expansions > MAX_SYMLINK_DEPTH) {
      return yield* refusal(
        ctx.linkPath,
        `it is a symlink to ${ctx.target}, creating a symlink loop`,
      );
    }
    const expanded = yield* validateTargetText(ctx.linkPath, next.value);
    queue.unshift(...expanded);
  });
};

const walkResolved = (
  start: readonly string[],
  initialQueue: readonly string[],
  ctx: WalkContext,
): Effect.Effect<string[], SyncOutPathError> =>
  Effect.gen(function* () {
    const current = [...start];
    const queue = [...initialQueue];
    while (queue.length > 0) {
      const segment = queue.shift();
      if (segment === undefined || segment === "" || segment === ".") {
        continue;
      }
      yield* stepSegment({ current, queue, ctx }, segment);
    }
    return current;
  });

/**
 * Resolves `linkPath`'s parent directory and then `target` component by
 * component through `symlinkAt`, rejecting escapes, `.git`, and loops.
 */
export const checkSymlinkTarget = (
  linkPath: string,
  target: string,
  symlinkAt: SymlinkLookup,
): Effect.Effect<void, SyncOutPathError> =>
  Effect.gen(function* () {
    const linkSegments = yield* validateLinkSegments(linkPath);
    const targetParts = yield* validateTargetText(linkPath, target);
    const ctx: WalkContext = { linkPath, target, symlinkAt, expansions: 0 };
    const parent = yield* walkResolved([], linkSegments.slice(0, -1), ctx);
    yield* walkResolved(parent, targetParts, ctx);
  });
