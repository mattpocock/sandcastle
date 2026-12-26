/**
 * Which symlinks a sandbox's patches would make on the host, and whether
 * each one stays inside the worktree. See `syncOut.ts`.
 *
 * A patch can create a symlink with any target. Git applies it, and a later
 * write through it (by sync-out, or anything else) would land wherever it
 * points. So before sync-out applies anything, every patch is checked for
 * disallowed MIME encodings and every symlink is resolved component by
 * component through known and host symlinks to ensure it stays inside the
 * worktree, outside `.git`, and free of loops.
 */

import { readFile } from "node:fs";
import { basename } from "node:path";
import { Effect, Option } from "effect";
import type { SyncOutPathError } from "./errors.js";
import type { FileChange } from "./patchFileChanges.js";
import { parsePatch } from "./patchFileChanges.js";
import { checkPatchMime } from "./syncOutPatchMime.js";
import { refusal } from "./syncOutRefusal.js";
import type { SymlinkLookup } from "./syncOutSymlinkWalk.js";
import { checkSymlinkTarget, normalizeRelPath } from "./syncOutSymlinkWalk.js";

export type { SymlinkLookup } from "./syncOutSymlinkWalk.js";

const targetOf = (
  change: FileChange,
  symlinkAt: SymlinkLookup,
): Effect.Effect<Option.Option<string>> => {
  if (change.newLines.length > 0) {
    return Effect.succeed(
      change.newLines.length === 1
        ? Option.fromNullable(change.newLines[0])
        : Option.none(),
    );
  }
  return change.from === undefined
    ? Effect.succeed(Option.none())
    : symlinkAt(normalizeRelPath(change.from));
};

const checkChange = (
  change: FileChange,
  path: string,
  symlinkAt: SymlinkLookup,
): Effect.Effect<Option.Option<string>, SyncOutPathError> =>
  Effect.gen(function* () {
    const keepsType = !change.symlink && change.newLines.length === 0;
    if (!change.symlink && !(keepsType && change.from !== undefined)) {
      return Option.none();
    }
    if (change.binary || change.modeOnly) {
      return yield* refusal(path, "a symlink whose target can't be checked");
    }
    const target = yield* targetOf(change, symlinkAt);
    if (Option.isNone(target)) {
      return change.symlink
        ? yield* refusal(path, "a symlink whose target can't be checked")
        : Option.none();
    }
    yield* checkSymlinkTarget(path, target.value, symlinkAt);
    return target;
  });

interface PatchEntry {
  readonly label: string;
  readonly text: string;
}

interface SymlinkState {
  readonly made: Map<string, Option.Option<string>>;
  readonly liveSymlinks: Map<string, string>;
  readonly symlinkAt: SymlinkLookup;
}

const applyChange = (
  change: FileChange,
  state: SymlinkState,
): Effect.Effect<void, SyncOutPathError> => {
  const { made, liveSymlinks, symlinkAt } = state;
  return Effect.gen(function* () {
    const rawPath = change.deleted
      ? (change.path ?? change.oldPath)
      : change.path;
    if (rawPath === undefined) {
      if (change.symlink) {
        return yield* refusal("(unknown)", "a symlink with no path");
      }
      return;
    }
    const normPath = normalizeRelPath(rawPath);
    const nextVal = change.deleted
      ? Option.none<string>()
      : yield* checkChange(change, normPath, symlinkAt);
    if (change.renamed && change.from !== undefined) {
      const normFrom = normalizeRelPath(change.from);
      made.set(normFrom, Option.none());
      liveSymlinks.delete(normFrom);
    }
    made.set(normPath, nextVal);
    if (Option.isSome(nextVal)) {
      liveSymlinks.set(normPath, nextVal.value);
    } else {
      liveSymlinks.delete(normPath);
    }
    for (const [link, target] of liveSymlinks) {
      yield* checkSymlinkTarget(link, target, symlinkAt);
    }
  });
};

const checkNamedPatches = (
  patches: readonly PatchEntry[],
  hostSymlinkAt: SymlinkLookup,
): Effect.Effect<void, SyncOutPathError> =>
  Effect.gen(function* () {
    for (const patch of patches) {
      yield* checkPatchMime(patch.text, patch.label);
    }
    const made = new Map<string, Option.Option<string>>();
    const liveSymlinks = new Map<string, string>();
    const symlinkAt: SymlinkLookup = (relPath) => {
      const norm = normalizeRelPath(relPath);
      return Option.match(Option.fromNullable(made.get(norm)), {
        onNone: () => hostSymlinkAt(norm),
        onSome: (known) => Effect.succeed(known),
      });
    };
    const changes = patches.flatMap((patch) => parsePatch(patch.text));
    for (const change of changes) {
      yield* applyChange(change, { made, liveSymlinks, symlinkAt });
    }
  });

/**
 * Checks every patch for disallowed MIME encodings and ensures every symlink a
 * series of patches creates, changes, renames, or copies stays inside the
 * worktree and outside `.git`, re-checking existing symlinks after each change.
 */
export const checkPatchSymlinks = (
  patches: readonly string[],
  hostSymlinkAt: SymlinkLookup,
): Effect.Effect<void, SyncOutPathError> =>
  checkNamedPatches(
    patches.map((text) => ({ label: "(patch)", text })),
    hostSymlinkAt,
  );

/** {@link checkPatchSymlinks} for the patch files at `paths`. */
export const checkPatchFileSymlinks = (
  paths: readonly string[],
  hostSymlinkAt: SymlinkLookup,
): Effect.Effect<void, SyncOutPathError> =>
  Effect.gen(function* () {
    const patches = yield* Effect.all(
      paths.map((path) =>
        Effect.async<PatchEntry, SyncOutPathError>((resume) => {
          readFile(path, "utf8", (error, text) => {
            resume(
              error === null
                ? Effect.succeed({ label: basename(path), text })
                : Effect.fail(refusal(path, "the patch can't be read")),
            );
          });
        }),
      ),
    );
    yield* checkNamedPatches(patches, hostSymlinkAt);
  });
