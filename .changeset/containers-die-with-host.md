---
"@ai-hero/sandcastle": patch
---

`docker()` and `podman()` (from `@ai-hero/sandcastle/sandboxes/docker` and `/podman`) containers no longer outlive the Node process that started them. Before, a process that was killed with `SIGKILL` (a parent's timeout, the OOM killer, `systemctl kill`) left its container running for good, along with any agent still working inside it. Now the container's first process holds a pipe from your Node process and exits when that pipe closes, however the process ended, and Docker or Podman removes the container. Nothing has to run on the host for this, so it works on Docker Desktop for macOS and Windows too.

The containers now start with `--rm`, so a stopped one is removed rather than left behind. With `docker()`, the image's own `ENTRYPOINT` and `CMD` (or an `--entrypoint` in `runArgs`) still run, as a child of Sandcastle's first process rather than as the first process itself. Closing a `docker()` sandbox is also quicker, as it no longer waits for `docker stop` to time out on `sleep infinity`.
