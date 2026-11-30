---
"@ai-hero/sandcastle": minor
---

v1's `seatbelt()` takes a new `create.machServices` option: `{ register?: string[]; lookup?: string[] }`, the extra Mach services a sandbox may register or look up. A name ending in `*` is a prefix. A bare `"*"`, or a name with quotes, parens or whitespace, throws at construction. It is off by default, so the default profile is unchanged. It is saved with the sandbox, so a reattached sandbox keeps the services it was made with. Headless Chromium starts with `create: { machServices: { register: ["org.chromium.*"], lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"] } }`, the browser shown through `create.toolchainPaths`, and `--no-sandbox`. Thanks to @adamburmister for the report and the minimal rules.
