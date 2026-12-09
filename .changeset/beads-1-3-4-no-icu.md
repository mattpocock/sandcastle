---
"@ai-hero/sandcastle": patch
---

`sandcastle init --issue-tracker beads` now pins bd 1.3.4 in the scaffolded Dockerfile or Containerfile, up from 1.3.2, and no longer installs `dpkg-dev` and `libicu72` or symlinks ICU 72 libraries as 74. bd's release binaries link only against libc, so the image never needed them. Upgrade the host's bd to 1.3.4 too: init warns when it differs.
