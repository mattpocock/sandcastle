import { realpath } from "node:fs";

/**
 * `fs.realpath` for host paths that are compared with each other or with the
 * paths git prints.
 *
 * On Windows a folder can have two names: its long name and an 8.3 short
 * alias (`C:\Users\RUNNER~1` for `C:\Users\runneradmin`). Node's JS
 * `realpath` keeps whichever spelling it is given, while git prints the long
 * one, so the same folder compared unequal with itself: a second worktree
 * created from a short-path cwd pruned the first as an orphan (#1381). The
 * native `realpath` asks Windows for the final path, as git does, and gives
 * the long name. Elsewhere the JS `realpath` is kept, as before.
 */
export const hostRealpath = (
  p: string,
  done: (error: NodeJS.ErrnoException | null, real: string) => void,
): void => {
  if (process.platform === "win32") {
    realpath.native(p, done);
  } else {
    realpath(p, done);
  }
};
