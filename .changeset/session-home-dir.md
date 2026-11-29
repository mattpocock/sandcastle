---
"@ai-hero/sandcastle": patch
---

On Windows without `HOME` set (cmd and PowerShell don't set it), agent sessions are now saved to and resumed from the user's real home folder. Before, Sandcastle used a literal `~` folder relative to the current directory, so sessions landed in `~\.claude\projects\...` inside the repo. The home folder now comes from `os.homedir()`, which reads `HOME` on macOS and Linux as before, and `USERPROFILE` on Windows. Thanks to @0x2AI for the report and the fix.
