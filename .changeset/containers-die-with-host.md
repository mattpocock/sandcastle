---
"@ai-hero/sandcastle": patch
---

`docker()` and `podman()` (from `@ai-hero/sandcastle/sandboxes/docker` and `/podman`) containers no longer outlive the process that started them, even if it's killed. Before, a process killed with `SIGKILL` (by a parent's timeout, the OOM killer or `systemctl kill`) left its container running for good, along with any agent still working inside it. Now each sandbox starts a small watcher process on the host before its container (`sh`, or `node` on Windows), which removes the container once your process is gone, however it ended. The watcher exits when the sandbox closes, and never keeps your process alive. The `@ai-hero/sandcastle/v1/sandboxes/docker` and `/podman` providers, whose containers outlive the process by design, are unchanged.
