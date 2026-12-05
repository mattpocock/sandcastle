---
"@ai-hero/sandcastle": patch
---

Hardening: `docker()` and `podman()` (`@ai-hero/sandcastle/sandboxes/docker` and `…/sandboxes/podman`) no longer put env values on the `docker run` / `podman run` command line. Each variable is passed as `-e KEY`, and its value reaches the container through the engine CLI's own environment. Variables the CLI reads itself (such as `HOME`, `PATH`, `DOCKER_*` and proxy settings) still go on the command line when the sandbox's value differs from the host's, so the CLI keeps using the host's configuration. So do empty values, and, on Windows, a variable whose name differs only in case from an earlier one. The v1 providers already pass env through an owner-only `--env-file`, and are unchanged.
