---
"@ai-hero/sandcastle": minor
---

`seatbelt()` takes a new `chromium` option. With `chromium: true`, headless Chromium (Playwright, Puppeteer, `chrome-headless-shell`) can start, instead of failing with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`. It adds two Mach rules and nothing else: `mach-register` for `org.chromium.*` and `mach-lookup` for `org.chromium.Chromium.MachPortRendezvousServer.*`. The default profile is unchanged. Thanks to @adamburmister for the report and the minimal rules.
