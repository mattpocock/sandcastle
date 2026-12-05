---
"@ai-hero/sandcastle": minor
---

v1 (`@ai-hero/sandcastle/v1`): `docker()` and `podman()` take `create.runArgs`, extra `docker run` / `podman run` flags for the ones there's no setting for, such as `["--security-opt", "no-new-privileges"]`. They go after Sandcastle's own flags and just before the image. A flag Sandcastle sets itself or has a setting for (env, mounts, devices, `--user`, `--network`, `--label`, the entrypoint, the name, how the container starts and ends, plus `--userns` on Podman) throws when the provider is made, naming what to use instead.
