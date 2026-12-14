---
"@ai-hero/sandcastle": minor
---

`docker()` and `podman()` (from `@ai-hero/sandcastle/sandboxes/docker` and `/podman`) containers no longer outlive the Node process that started them. Before, a process killed with `SIGKILL` (by a parent's timeout, the OOM killer or `systemctl kill`) left its container running for good, along with any agent still working inside it. Now the container's first process holds a pipe from your Node process and exits when that pipe closes, however the process ended, and Docker or Podman removes the container. Nothing has to run on the host for this, so it works on Docker Desktop for macOS and Windows too.

Behaviour changes:

- Containers now start with `--rm`, so a stopped container is removed, not kept.
- With `docker()`, the image's `ENTRYPOINT` and `CMD` still run, but not as the container's first process. Images that need to be the first process, such as s6-overlay or systemd images, won't work properly.
- `--restart` in `runArgs` is now rejected when the provider is made.
- The container stops if its `docker` or `podman` CLI process dies.
- Images need `sh`.
- `close()` is much faster.
