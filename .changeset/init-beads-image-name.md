---
"@ai-hero/sandcastle": patch
---

`sandcastle init --image-name <name> --issue-tracker beads` now passes both the image name and the Beads `sandboxOptions` to every sandbox provider call in the main file. Before, the main file declared `sandboxOptions` but never used them, so no sandbox got the host's `.beads/`.
