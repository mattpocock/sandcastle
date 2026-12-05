---
"@ai-hero/sandcastle": patch
---

Fix `podman()` leaving containers behind as `Exited` after `SIGINT`/`SIGTERM` when `podman rm -f --time 0` exceeds the 5 s synchronous shutdown timeout: teardown now falls back to a detached `podman rm -f --time 0` that outlives the exiting process.
