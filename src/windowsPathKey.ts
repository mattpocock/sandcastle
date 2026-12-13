/**
 * A Windows host path in the form every spelling of it shares, for comparing
 * two of them: forward slashes, lowercase.
 *
 * Windows paths are case-insensitive, and the same folder reaches Sandcastle
 * spelled more than one way. A cwd can carry a lowercase drive letter
 * (`c:\repo`, as VS Code's terminal gives), while git writes a worktree's
 * `gitdir:` pointer with its own spelling (`C:/repo/.git/worktrees/<name>`),
 * so an exact comparison of the two never matched (#1897).
 *
 * The key is as long as `p`, character for character (a character whose
 * lowercase is longer, like `İ`, is kept), so a prefix matched on keys can be
 * sliced off the path itself.
 */
export const windowsPathKey = (p: string): string =>
  p.replaceAll(/\\|[^\\]/gu, (char) => {
    if (char === "\\") {
      return "/";
    }
    const lower = char.toLowerCase();
    return lower.length === char.length ? lower : char;
  });
