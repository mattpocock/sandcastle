---
"@ai-hero/sandcastle": minor
---

v1's `seatbelt()` takes a new `create.chromium` option. With `chromium: true`, headless Chromium (Playwright, Puppeteer, `chrome-headless-shell`) can start, instead of failing with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`. It adds two Mach rules and nothing else: `mach-register` for `org.chromium.*` and `mach-lookup` for `org.chromium.Chromium.MachPortRendezvousServer.*`. The default profile is unchanged, and a reattached sandbox keeps the setting it was made with. Thanks to @adamburmister for the report and the minimal rules.
