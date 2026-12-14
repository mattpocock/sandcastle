---
"@ai-hero/sandcastle": patch
---

`docker()` and `podman()` containers no longer outlive the process that started them, even if the process alone is killed (`SIGKILL`, the OOM killer, a crash, a closed terminal). Before, such a process left its container running for good, along with any agent still working inside it. Now each sandbox starts a small watcher process on the host before its container (`sh`, or `node` on Windows), which removes the container once your process is gone. The watcher exits when the sandbox closes, and never keeps your process alive. If the whole service or job is killed (a systemd unit stopped with `SIGKILL`, a killed CI job), the watcher goes with it and the container can be left behind: list leftovers with `docker ps -a --filter name=sandcastle-` (or `podman ps -a …`) and remove them with `rm -f`.
