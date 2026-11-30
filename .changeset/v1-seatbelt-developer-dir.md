---
"@ai-hero/sandcastle": patch
---

v1's `seatbelt()` now finds the developer dir on a Mac where `xcode-select` was never set, so `/usr/bin/git` no longer fails with `xcrun: error: unable to load libxcrun`. It falls back to `xcode-select -p` when `/var/db/xcode_select_link` is missing, and makes that dir readable (an Xcode.app's whole `Contents`, which Xcode's shims need). It also sets `xcrun_db` to a file in the sandbox's own tmp, so the shims stop printing `couldn't create cache file '…/xcrun_db-…'` on every call; a `xcrun_db` in `env` still wins. Thanks to @jflygare for the report.
