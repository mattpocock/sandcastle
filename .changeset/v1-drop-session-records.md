---
"@ai-hero/sandcastle": minor
---

v1 (`@ai-hero/sandcastle/v1`): session records are gone. A session's `record` option and its four sinks (`upload`, `webhook`, `directory`, `onRecord`) are removed, with `SessionRecord`, `SessionRecordOptions`, `RecordRedaction`, `NativeSessionFile`, `NativeSessionFormat`, `RecordDeliveryStatus` and `SessionRecordPointer`, and the `record` pointer on the finish report's session reports and on `status()`'s ended work. A detached run reports through the signed finish report alone. Redaction moves onto the session in the same shape: `redact: { values?, envVars? }` (the new `SessionRedaction`) on `SessionOptions`, and on the bundled tasks' inputs (`@ai-hero/sandcastle/v1/tasks`) in place of `record`, masks the events `follow()` reads. `RecordedEvent` is renamed `SessionEvent`. To keep a session's transcript, read it from the sandbox with `readTextFile` before closing it: the bundled tasks guide shows how.
