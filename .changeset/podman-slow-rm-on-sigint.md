---
"@ai-hero/sandcastle": patch
---

`podman()` removes its container after Ctrl+C even when `podman rm` takes longer than 5 seconds, as it can under load. The removal used to be cut off after 5 seconds, leaving the container `Exited` until you removed it by hand. Sandcastle still waits at most 5 seconds before exiting, then hands the removal to a detached `podman rm` that finishes in the background.
