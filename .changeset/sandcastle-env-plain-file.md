---
"@ai-hero/sandcastle": patch
---

Security: `.sandcastle/.env` is now read only as a plain file. A run fails with a clear error when it is a symlink, has a second hard link, is not a regular file, or sits in a `.sandcastle` directory that is a symlink. Under the `head` branch strategy, a bind-mount sandbox (`docker()`, `podman()`, `bwrap()`, `seatbelt()`) can no longer write, remove, rename or replace `.sandcastle/.env` or the `.sandcastle` directory; the rest of `.sandcastle` stays writable. When there is no `.sandcastle/.env`, an empty one, readable by its owner only, is created for the sandbox's lifetime and left in place. `seatbelt()` now makes a `DEVELOPER_DIR` readable only when it comes from your shell's environment or `seatbelt({ env })`, not from `.sandcastle/.env`.
