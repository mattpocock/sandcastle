---
"@ai-hero/sandcastle": minor
---

v1 (`@ai-hero/sandcastle/v1`): a session that failed after its agent started can be continued. Its `SessionFailedError` now carries `agent` and `workingDirectory` with `sessionId`, and `continueSession` takes it as well as a `SessionResult`, so a session stopped by a usage limit or an idle timeout can pick up where it left off. Invalid session ids are ignored: `continueSession` rejects them as it does a missing one.
