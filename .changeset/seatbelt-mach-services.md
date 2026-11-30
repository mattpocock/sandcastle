---
"@ai-hero/sandcastle": minor
---

`seatbelt()` takes a new `machServices` option: `{ register?: string[]; lookup?: string[] }`, the extra Mach services a sandbox may register or look up. A name ending in `*` is a prefix. A bare `"*"`, or a name with quotes, parens or whitespace, throws at construction. It is off by default, so the default profile is unchanged. It widens Mach IPC only, and the container-engine, XPC and git-control-file denies still come after it. Headless Chromium (Playwright, Puppeteer, `chrome-headless-shell`) used to fail with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`. It now starts with `machServices: { register: ["org.chromium.*"], lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"] }`, a readable browser and `--no-sandbox`. Thanks to @adamburmister for the report and the minimal rules.
