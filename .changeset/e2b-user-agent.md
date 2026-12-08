---
"@ai-hero/sandcastle": patch
---

`e2b()` now names Sandcastle in the `User-Agent` of E2B API requests, as `ai-hero-sandcastle/<version>`, so E2B can count sandboxes started by Sandcastle. The v1 `e2b()` does the same when it makes or reattaches a sandbox. The E2B SDK stores this process-wide, so your own E2B calls in the same process carry it too; a `User-Agent` passed in `headers` replaces it.
