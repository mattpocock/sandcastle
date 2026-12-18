/**
 * A host process that opens a branch's worktree with `createWorktree()`, for
 * the worktree lock tests. Run as a separate Node process (see
 * {@link openWorktreeInChild}): it prints `RESULT <json>`, the worktree's path
 * or the error, then either exits without calling `close()` (`exit`, like a
 * run that crashed) or stays alive until killed (`hold`, like a run still in
 * progress).
 *
 *   node --import tsx tests/helpers/openWorktree.ts <repo> <branch> <exit|hold>
 */

import { createWorktree } from "@ai-hero/sandcastle";

const [repo, branch, mode] = process.argv.slice(2);
if (repo === undefined || branch === undefined || mode === undefined) {
  throw new Error("usage: openWorktree.ts <repo> <branch> <exit|hold>");
}

const result = await createWorktree({
  branchStrategy: { type: "branch", branch },
  cwd: repo,
}).then(
  (wt) => ({ ok: true, path: wt.worktreePath }),
  (error: unknown) => ({ ok: false, error: String(error) }),
);
process.stdout.write(`RESULT ${JSON.stringify(result)}\n`);
if (mode === "hold") {
  // Keep the event loop alive until the test kills this process.
  setInterval(() => undefined, 60_000);
} else {
  process.exit(0);
}
