---
"@ai-hero/sandcastle": patch
---

`cursor()`, `opencode()` and `copilot()` now pass the prompt to the agent on stdin, as `claudeCode()`, `codex()` and `pi()` already do. A prompt on the command line failed before the agent started when it was too large (OpenCode's `spawn E2BIG` past 128 KiB, and a 120 KiB limit on Cursor and Copilot, now gone), and on Windows with `noSandbox()` whenever it had a newline, because npm's `.cmd` shims run under cmd.exe.
