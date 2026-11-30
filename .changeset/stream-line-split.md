---
"@ai-hero/sandcastle": patch
---

A streamed `exec` (`onLine`) now ends a stdout line only at `\n`, dropping one `\r` before it, as JSONL does. It used Node's `readline`, which also ends a line at a lone `\r` and, from Node 24 on, at U+2028 and U+2029. JSON allows those two characters unescaped inside a string, so an agent stream frame holding one was cut in two, and the run failed with errors like `Unterminated string in JSON`. This affected `noSandbox()`, `bwrap()`, `seatbelt()`, `docker()` and `podman()`. Thanks to @maximedupre for the report.
