---
"@ai-hero/sandcastle": patch
---

The notice that a run kept its worktree ("Run succeeded but worktree has uncommitted changes at …", with its review and clean-up commands) now goes through the run's display, so in log-to-file mode it is written to the run log instead of straight to stderr, where a caller that only reads the log never saw it. In terminal mode it still shows in the terminal (#931).
