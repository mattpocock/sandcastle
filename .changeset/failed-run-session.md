---
"@ai-hero/sandcastle": minor
---

A run that fails after its agent started a session, such as on a usage limit or an idle timeout, now captures that session to the host. The error carries its id as `sessionId`, and the host path as `sessionFilePath`, so the next run can continue it: `run({ ..., resumeSession: error.sessionId, maxIterations: 1 })`. Both are absent when there was no session to capture, or the capture failed.
