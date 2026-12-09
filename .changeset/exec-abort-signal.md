---
"@ai-hero/sandcastle": minor
---

`sandbox.exec()` takes a `signal`, an `AbortSignal` that cancels the command. Aborting it kills the command and every process it started, background ones included, then `exec()` rejects with the signal's reason. A signal that is already aborted starts nothing, and aborting after `exec()` settles does nothing. Every built-in sandbox provider supports it, and each provider handle's `exec` takes the same `signal`, so a custom sandbox provider can support it too.
