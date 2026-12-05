---
"@ai-hero/sandcastle": minor
---

`docker()` and `podman()` take `runArgs`, extra flags for `docker run` / `podman run` that Sandcastle has no option for. They go after Sandcastle's own flags and before the image, so `docker({ runArgs: ["--security-opt", "no-new-privileges", "--init"] })` hardens the container without new options. A flag Sandcastle sets itself or has an option for (`-e`, `-v`, `--user`, `--network`, `--name`, `-d` and the like, plus `--userns` and `--entrypoint` on Podman) throws when the provider is made, naming the option to use instead.
