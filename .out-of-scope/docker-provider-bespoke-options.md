# Bespoke per-feature options on the docker() provider

Sandcastle does not add a dedicated typed `docker()` option for every Docker run feature (custom `context`, `ports` publishing, `securityOpt`, `init`, and similar one-off flags).

## Why this is out of scope

Docker exposes a very large configuration surface — contexts, port publishing, networks, GPU reservations, resource limits, ulimits, capabilities, security options, dependent services, and more. Mirroring each one as a typed `docker()` option means the built-in provider grows without bound and its option type drifts toward "all of `docker run`, retyped in TypeScript." Each added flag is also a test and documentation commitment.

There is already an escape hatch for every `docker run` flag Sandcastle has no option for: **`runArgs`**, on both `docker()` and `podman()`. Its flags go on `run` as is, after Sandcastle's own and before the image, so `docker({ runArgs: ["--security-opt", "no-new-privileges", "--init"] })` needs no new option. Only the flags Sandcastle owns (env, mounts, user, network, resource limits, the container's name and how it starts) are refused, because each already has one home.

For what `runArgs` can't express, such as a different `docker run` shape or `docker compose`, write **a custom sandbox provider.** `createBindMountSandboxProvider()` and the `SandboxProvider` types are public and exported from `src/index.ts`, so a caller can wrap the container lifecycle themselves.

So the built-in `docker()` provider stays focused on the common path: a request for a new typed per-flag option is answered with `runArgs`, and full-fidelity Docker control lives in a custom provider.

## Prior requests

- #493 — "feat: Add Docker context option - support docker compatible runtimes"
- #519 — "Add ports option to docker() sandbox provider"
- #1814 — "Docker provider: support `--security-opt` (e.g. `no-new-privileges`), `--init`, ..." (the first two are answered by `runArgs`)
