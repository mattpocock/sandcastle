---
"@ai-hero/sandcastle": patch
---

A command that exits without reading all its stdin no longer crashes the host process with an unhandled `write EPIPE` (`write EOF` on Windows) in `docker()`, `podman()` and `noSandbox()`. Its exit code and output decide the result, as for any other command. If its stdin can't be delivered for any other reason, the `exec` rejects and says why.
