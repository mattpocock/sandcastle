---
"@ai-hero/sandcastle": patch
---

`sandcastle init --issue-tracker beads` no longer says "bd isn't on your PATH" when the host's `bd` is on the PATH but `bd version` fails. It now says `bd version` failed, and shows what bd printed.
