---
"@ai-hero/sandcastle": minor
---

v1's `seatbelt()` takes a new `create.fsevents` option. With `fsevents: true`, a sandbox may use FSEvents, so watching a folder (`fs.watch` on a directory, recursive watch mode in test runners and dev servers) works in it. It's off by default, because it also lets the sandbox see the names of files outside its readable paths, and when they change. Without it, those watchers fail at once; use a polling watcher instead. Any value other than a boolean throws at construction.
