---
"@ai-hero/sandcastle": patch
---

Fix `codex({ approvalsReviewer: "auto_review" })` on current Codex CLIs. The provider passed `-a on-request -s danger-full-access`, but `codex exec` rejects `-a` (a top-level `codex` option since Codex 0.145), and `codex exec resume`/`fork` reject `-s` too, so every auto-review run exited with code 2. It now sets the approval policy and sandbox with `-c approval_policy="on-request" -c sandbox_mode="danger-full-access"`, which fresh runs, resume and fork all accept.
