---
"@ai-hero/sandcastle": patch
---

A streamed `exec` (`onLine`) now ends a stdout line only at `\n`, dropping one `\r` before it, as JSONL does. It used Node's `readline`, which also ends a line at a lone `\r` and, from Node 24 on, at U+2028 and U+2029. JSON allows those two characters unescaped inside a string, so an agent stream frame holding one was cut in two, and the run failed with errors like `Unterminated string in JSON`. This affected `noSandbox()`, `bwrap()`, `seatbelt()`, `docker()` and `podman()`. In v1 it also covers a session's agent stdout in the supervisor, the supervisor's and the local keeper's requests and replies, `host()` and `fakeSandbox()` streams, and `fakeAgent()`'s input, so a prompt, a sent message or a command's output holding those characters arrives whole. Thanks to @maximedupre for the report.
