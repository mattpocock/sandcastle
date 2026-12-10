---
"@ai-hero/sandcastle": patch
---

`docker()` and `podman()` no longer put a sandbox's dynamic-loader variables (`LD_PRELOAD`, `LD_LIBRARY_PATH`, `LD_AUDIT` and the rest of `LD_*`, and `DYLD_*`) in the environment of the host's `docker` / `podman` process, where they changed which libraries the CLI itself loaded. Like the other variables the CLI reads, a value that differs from the host's goes on the `docker run` / `podman run` command line as `-e KEY=value`, and the CLI keeps the host's value, or none. The container still gets the sandbox's value.
