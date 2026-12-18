import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createWorktree } from "@ai-hero/sandcastle";
import type { CreateWorktreeOptions } from "@ai-hero/sandcastle";

/**
 * Leaves `options`' worktree on disk the way an earlier run that kept it
 * does: opens it, closes it while it has uncommitted changes, so close()
 * keeps it and gives its lock back, then undoes the change. The worktree is
 * clean again, so the next open reuses it and refreshes it from origin.
 * Resolves with its path.
 */
export const keptWorktree = async (
  options: CreateWorktreeOptions,
): Promise<string> => {
  const worktree = await createWorktree(options);
  const change = path.join(worktree.worktreePath, ".kept-by-an-earlier-run");
  writeFileSync(change, "");
  await worktree.close();
  rmSync(change);
  return worktree.worktreePath;
};
