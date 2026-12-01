/**
 * The `mktemp` shim `seatbelt()` writes into a sandbox's private bin dir,
 * first on its `PATH` (#1784). Apple's mktemp ignores TMPDIR and picks the
 * host's per-user temp dir, which the profile denies. Used only by
 * `seatbelt()`.
 *
 * POSIX sh. tests/seatbelt-mktemp-shim.test.ts reads the script from this
 * file and runs it, so keep it a plain template literal: no backticks, no
 * backslashes, and only `\${` escapes.
 */
export const MKTEMP_SHIM = `#!/bin/sh
# seatbelt()'s mktemp, first on the sandbox's PATH. Apple's mktemp ignores
# TMPDIR and picks the host's per-user temp dir, which the sandbox can't
# write. So when the call names neither a dir (-p, --tmpdir) nor a template,
# add -p "$TMPDIR". Otherwise run it unchanged: -p would move a relative
# template.
[ -n "$TMPDIR" ] || exec /usr/bin/mktemp "$@"
skip= opts=1
for a; do
  if [ -n "$skip" ]; then skip=; continue; fi
  case $opts$a in
    1--) opts= ;;
    1--tmpdir*) exec /usr/bin/mktemp "$@" ;;
    1--*) ;;
    1-?*)
      # A cluster of short options: the first p or t takes the rest of it,
      # or the next argument.
      o=\${a#-}
      o=\${a#-"\${o%%[pt]*}"}
      case $o in
        p*) exec /usr/bin/mktemp "$@" ;;
        t) skip=1 ;;
      esac
      ;;
    *) exec /usr/bin/mktemp "$@" ;;
  esac
done
exec /usr/bin/mktemp -p "$TMPDIR" "$@"
`;
