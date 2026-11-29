---
"@ai-hero/sandcastle": patch
---

`seatbelt()` now finds the developer dir on a Mac where `xcode-select` was never set, so `/usr/bin/git` no longer fails at sandbox setup with `xcrun: error: unable to load libxcrun`. It takes `DEVELOPER_DIR` from the sandbox's env, then `/var/db/xcode_select_link`, then `xcode-select -p`, and makes that dir readable (an Xcode.app's whole `Contents`, which Xcode's shims need). It also sets `xcrun_db` to a file in the sandbox's private temp dir, so the shims stop printing `couldn't create cache file '…/xcrun_db-…'` on every call; a `xcrun_db` set in the env still wins. Thanks to @jflygare for the report and the diagnosis.
