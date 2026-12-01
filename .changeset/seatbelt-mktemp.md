---
"@ai-hero/sandcastle": patch
---

`mktemp` now works inside `seatbelt()`. macOS's `mktemp` ignores `TMPDIR` and makes its file in your user temp dir, which the sandbox can't write, so `mktemp`, `mktemp -d` and `mktemp -t foo` failed with `mkstemp failed on /var/folders/…: Operation not permitted`, and so did tools that call it, like hk's builtins. `seatbelt()` now puts a small `mktemp` first on the sandbox's `PATH`, read-only to the sandbox: when a call names neither a dir (`-p`, `--tmpdir`) nor a template, it adds `-p "$TMPDIR"`; otherwise it runs `/usr/bin/mktemp` unchanged. A call to `/usr/bin/mktemp` by its full path skips it; give that call `-p "$TMPDIR"`. Thanks to @CallumKerson for the report, the diagnosis and the shim.
