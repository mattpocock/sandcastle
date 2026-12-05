# Sandbox provider config: can sandbox providers take a typed, generated `config` like agent providers do?

Research note for #1814, which asks `docker()` for `securityOpt`, `init`, and a way to keep env values off the `docker run` command line. In reply, the maintainer asked whether sandbox providers should get a provider config, synchronised from upstream the way [agent config](../../GLOSSARY.md) now is. This note answers that for every sandbox provider in `src/sandboxes/`:

1. what its options type is today, and whether it passes the upstream SDK's own option types through;
2. whether upstream publishes a machine-readable schema or types package Sandcastle could pin and generate from;
3. how a generated config would reach the sandbox (for Docker and Podman: mapped to `docker run` flags, or sent to the Engine API);
4. which keys would duplicate Sandcastle's own options, and so need rejecting as agent config rejects them;
5. whether the answer changes on `release/v1`.

It ends with a recommendation and the decisions it needs. It proposes no code.

## The precedent

Typed agent config shipped in 0.18.0 (#1796, #1808). `codex()`, `claudeCode()` and `opencode()` take a `config` whose type is generated from a pinned upstream schema (`scripts/agent-config-manifest.json`, `npm run agent-config`), checked in CI with `--check`, and refreshed by a weekly workflow (`.github/workflows/agent-config-refresh.yml`) that opens one PR. A key that duplicates a provider option is left out of the type and throws at construction (`src/agentConfigOwnedKeys.ts`). Behind it sits `extraArgs` (#1794), a raw escape hatch for every flag Sandcastle doesn't model.

Two facts made that design work, and both matter below (from [agent-cli-options.md](./agent-cli-options.md) and #1796):

- **The agent CLI runs inside the sandbox, not in the user's `node_modules`.** There is no installed package to borrow types from, so Sandcastle has to pin and copy them.
- **Each agent has one transport that takes the whole config verbatim**: `-c dotted.key=…` for Codex, `--settings <json>` for Claude Code, `OPENCODE_CONFIG_CONTENT` for OpenCode. Sandcastle serialises the object; it never maps key by key.

Neither fact holds for sandbox providers, in opposite directions: the isolated providers' SDKs _are_ in the user's `node_modules`, and Docker's and Podman's CLIs have no transport that takes a config object.

## Method and versions

Sandcastle sources were read at `main` `8e75d9a9` and `release/v1` `bd29265f` (both 2026-12-05). Provider SDK types were read from the versions in `package-lock.json` (`npm ci`); `@vercel/sandbox` is not a dev dependency, so its tarballs were fetched with `npm pack`. Upstream schemas were downloaded from the URLs cited inline. Versions current on 2026-12-05:

| Upstream                     | Version                                  | Licence           |
| ---------------------------- | ---------------------------------------- | ----------------- |
| Docker Engine (`moby/moby`)  | `docker-v29.10.1` (2026-11-24), API 1.57 | Apache-2.0        |
| Docker CLI (`docker/cli`)    | `v29.10.1`                               | Apache-2.0        |
| Podman (`containers/podman`) | `v6.2.1` (2026-11-24)                    | Apache-2.0        |
| Bubblewrap                   | `v0.13.1`                                | LGPL-2.0-or-later |
| `e2b`                        | 2.62.0                                   | MIT               |
| `modal`                      | 0.11.1                                   | Apache-2.0        |
| `@daytona/sdk`               | 0.227.0                                  | Apache-2.0        |
| `@fly/sprites`               | 0.2.4                                    | MIT               |
| `@vercel/sandbox`            | 5.2.0 (5.0.0 released 2026-11-25)        | Apache-2.0        |

## Summary

| Provider      | Options today                                                                                             | Upstream machine-readable source                                                                                                 | Transport for a config object                                     | Generated, weekly-synced `config`? |
| ------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------- |
| `docker()`    | 14 hand-written options, each rendered as a `docker run` flag                                             | Engine API OpenAPI 3.2.0 (`api/openapi.yaml`, API 1.57), versioned and Apache-2.0. `HostConfig` has 70 properties.               | None on the CLI. Only the Engine API (`POST /containers/create`). | No (see options A–D below).        |
| `podman()`    | 15 hand-written options (`docker()`'s plus `userns`), rendered inline as `podman run` flags               | libpod Swagger 2.0, but no per-release file for any 6.x release; `info.version` reads `5.0.0`. Compat API mirrors Docker's 1.44. | None on the CLI. Only the REST API.                               | No.                                |
| `bwrap()`     | `env`, `mounts`, `maxOutputTailChars`                                                                     | None (a man page, `bwrap.xml`).                                                                                                  | n/a                                                               | No.                                |
| `seatbelt()`  | `env`, `mounts`, `network`, `machServices`, `fsevents`, `maxOutputTailChars`                              | None (SBPL has no published schema).                                                                                             | n/a                                                               | No.                                |
| `e2b()`       | `extends Omit<SandboxOpts, "envs" \| "lifecycle">`: SDK pass-through                                      | The SDK's own `.d.ts`, in the user's `node_modules`.                                                                             | The SDK call.                                                     | Not needed: already pass-through.  |
| `modal()`     | `create?: Omit<SandboxCreateParams, "timeoutMs">`: SDK pass-through                                       | Same.                                                                                                                            | The SDK call.                                                     | Not needed.                        |
| `daytona()`   | `create?: CreateSandboxFromImageParams \| CreateSandboxFromSnapshotParams`: SDK pass-through              | Same.                                                                                                                            | The SDK call.                                                     | Not needed.                        |
| `vercel()`    | A hand-copied subset of `Sandbox.create()` params, typed by an ambient shim. It has drifted from SDK 5.x. | Same (but the SDK is not installed in this repo).                                                                                | The SDK call.                                                     | No; switch to pass-through.        |
| `sprites()`   | `token`, `env`, `maxOutputTailChars`; `createSprite(name)` gets no options                                | Same.                                                                                                                            | The SDK call.                                                     | No; add pass-through.              |
| `noSandbox()` | `env`, `maxOutputTailChars`                                                                               | n/a                                                                                                                              | n/a                                                               | No.                                |

The pattern: **the agent-config machinery (pin, generate, weekly refresh) fits none of the sandbox providers.** For the isolated providers, the user's installed SDK already supplies types that match the runtime they will actually call, which a pinned copy can't beat; three of five already pass them through. For Docker and Podman, a schema exists, but no CLI transport accepts it, so a generated type would need either a hand-written mapping to flags (which the weekly refresh can't keep up to date) or a move to the Engine API. And for #1814 the cheaper lever is the one agent providers got first: a raw escape hatch, `runArgs`, on `docker()` and `podman()`.

## Drift found on the way

These are outside #1814; each deserves its own issue.

1. **`vercel()` passes `runtime`, which `@vercel/sandbox` 5.x no longer has.** `toCreateParams` sends `runtime: o.runtime ?? o.template` (`src/sandboxes/vercel.ts:181`, `main` `8e75d9a9`). `runtime` appears 8 times in `dist/sandbox.d.ts` of 3.0.0 and 4.0.0, and 0 times in 5.0.0 and 5.2.0, whose image selector is now `image` (a Vercel Container Registry reference) plus `architecture` (`npm pack @vercel/sandbox@<v>`, `dist/sandbox.d.ts`). `main`'s peer range is `>=1.0.0` (`package.json:137`), so it admits 5.x; `release/v1` caps it at `>=3.8.0 <5.0.0`.
2. **`vercel()`'s pass-through is a hand-copied subset.** SDK 5.2.0's `BaseCreateSandboxParams` also has `name`, `networkId`, `tags`, `region`, `failoverRegions`, `mounts`, `credentials`, `snapshotExpiration`, `keepLastSnapshots` and others, and `networkPolicy` is a typed `NetworkPolicy`; Sandcastle types it as `Record<string, unknown>` (`src/sandboxes/vercel.ts:35-145`). The SDK is typed by a hand-written ambient module, `src/vercel-sandbox.d.ts`, whose `Sandbox.create` takes `Record<string, unknown>`.
3. **Env precedence differs across the pass-through providers.** `e2b()` omits the SDK's `envs` and sets it itself (`src/sandboxes/e2b.ts:28,104`). `modal()` lets `create.env` win over the resolved env (`src/sandboxes/modal.ts:246`), and `daytona()` lets `create.envVars` win (`src/sandboxes/daytona.ts:261`). Under agent config's "every setting has one home" rule, all three would omit the SDK's env key.

## Docker

### Options today

`DockerOptions` (`src/sandboxes/docker.ts:37-160`, `main` `8e75d9a9`): `imageName`, `containerUid`, `containerGid`, `selinuxLabel`, `mounts`, `env`, `network`, `groups`, `capDrop`, `devices`, `maxOutputTailChars`, `cpus`, `memory`, `pidsLimit`. No upstream type is passed through. `runFlags` (`src/DockerLifecycle.ts:116`) renders them, and `startContainer` runs:

```
docker run -d --name sandcastle-<uuid> -e K=V… -v host:sandbox[:ro][,z]… -w <worktree> --user <uid>:<gid> [--network N]… [--group-add G]… [--cap-drop C]… [--device D]… [--cpus N] [--memory M --memory-swap M] [--pids-limit N] <image>
```

Setup steps then run as `docker exec --user 0:0 …` (`src/sandboxes/docker.ts:240-255`). `.out-of-scope/docker-provider-bespoke-options.md` refuses a typed option per Docker feature and points to a custom provider instead; `groups`, `devices` and `cpus` were each added as a typed option just before that file (2026-05-26, #662, #665), and `capDrop`, `memory` and `pidsLimit` after it (2026-11-01 and 2026-11-10), so the list keeps growing one flag at a time.

### Upstream schema

- **Engine API.** `api/openapi.yaml` in `moby/moby` is "An OpenAPI 3.2.0 definition of the Engine API" and the source of truth; `api/swagger.yaml` is a generated Swagger 2.0 copy "for existing tooling" ([api/README.md at docker-v29.10.1](https://github.com/moby/moby/blob/docker-v29.10.1/api/README.md)). At `docker-v29.10.1` it declares `info.version: "1.57"` and server `/v1.57` ([api/openapi.yaml](https://github.com/moby/moby/blob/docker-v29.10.1/api/openapi.yaml)). Each API version is also served frozen at `https://docs.docker.com/reference/api/engine/version/v1.<N>.yaml` (v1.52 and v1.57 both return 200), and the API is a Go module tagged `api/v1.57.0`. Licence: Apache-2.0 (`gh api repos/moby/moby/license`).
- **Shape.** `POST /containers/create` (`operationId: ContainerCreate`) takes `allOf: [ContainerConfig, {HostConfig, NetworkingConfig}]`. `ContainerConfig` has 24 properties (`Image`, `Env`, `User`, `WorkingDir`, `Entrypoint`, `Cmd`, …). `HostConfig` is `allOf: [Resources, {…}]` with 70 properties in total, 30 of them from `Resources`: `Binds`, `Mounts`, `CapAdd`, `CapDrop`, `SecurityOpt`, `Init`, `GroupAdd`, `Devices`, `NanoCpus`, `Memory`, `MemorySwap`, `PidsLimit`, `NetworkMode`, `UsernsMode`, `ReadonlyRootfs`, `Privileged`, `Ulimits`, `Tmpfs`, `Umask`, … (parsed from `openapi.yaml` at `docker-v29.10.1`).
- **Churn is low.** In `api/docs/CHANGELOG.md` at `docker-v29.10.1`, lines mentioning `HostConfig` or `/containers/create` number 7 in v1.44, 2 each in v1.45 and v1.46, 4 in v1.48, 2 in v1.52, 1 in v1.56 (`HostConfig.Umask`), and none in v1.47, v1.49–v1.51, v1.53–v1.55 or v1.57. A weekly refresh would usually find nothing; Codex's config schema, by contrast, changes several times a day on its main branch ([agent-cli-options.md](./agent-cli-options.md)).
- **Old daemons.** Docker Engine 29.10.1 accepts API versions down to 1.40 by default (`defaultMinAPIVersion = "1.40"`, [daemon/config/config.go](https://github.com/moby/moby/blob/docker-v29.10.1/daemon/config/config.go)), so a type generated from 1.57 would advertise fields older daemons ignore or reject; `Umask` needs 1.56.
- **CLI flags.** No JSON help. The flag-to-`HostConfig` mapping is hand-written Go: `parse()` in [cli/command/container/opts.go at v29.10.1](https://github.com/docker/cli/blob/v29.10.1/cli/command/container/opts.go). docker/cli can emit a YAML reference per command (`scripts/docs/generate-yaml.sh`), and `docker/docs` vendors it: [`data/cli/engine/docker_container_run.yaml`](https://github.com/docker/docs/blob/main/data/cli/engine/docker_container_run.yaml) lists 108 options with a `value_type` (`list`, `map`, `bytes`, `ulimit`, `mount`, `gpu-request`, …) and `min_api_version`. It is not a release asset, and the vendored copy lags: its last sync is "cli: sync docs with docker/cli v29.8.0" (`091d3cf2`, 2026-09-04), two minors behind.

### How a generated config would reach the container

The CLI has no flag that takes a `HostConfig` or `ContainerCreate` body, so there are four ways to do it.

**A. Generate `HostConfig`, map each key to a `docker run` flag.** Coverage is partial and the mapping is the expensive part:

- It is a hand-written inverse of docker/cli's `parse()`, with unit and shape conversions per key: `NanoCpus` → `--cpus`, `Memory` (bytes) → `--memory`, `Ulimits[]` → `--ulimit name=soft:hard`, `PortBindings` → `-p`, `Mounts[]` → `--mount type=…,src=…`, `LogConfig` → `--log-driver`/`--log-opt`, `DeviceRequests` → `--gpus`.
- Some keys have no flag. `MaskedPaths` and `ReadonlyPaths` are reachable only as all-or-nothing through `--security-opt systempaths=unconfined` (`parseSystemPaths` in `opts.go`); `ConsoleSize` is set from the terminal; `Cgroup` has no flag.
- **It breaks the weekly-sync promise.** When the refresh adds a `HostConfig` key, the type would offer it at once, but it would render nothing until someone writes its flag mapping. The renderer must then throw on unmapped keys, so "synchronised" types would accept keys that fail at runtime. Agent config never has this problem because its transports take the object whole.

**B. Create containers through the Engine API.** Coverage is complete: `HostConfig` goes over the wire as generated. The costs:

- **Finding the daemon.** The `docker` CLI resolves `DOCKER_HOST`, `DOCKER_CONTEXT` and the current context, TLS settings, `ssh://` hosts, and the Docker Desktop, Colima, OrbStack and rootless socket paths. Sandcastle gets all of that free today by shelling out; it would have to reimplement it (or adopt a client library: today its only runtime dependencies are `@clack/prompts` and `@standard-schema/spec`, `package.json:130-133`). Contexts were requested in #493 and refused.
- **Two transports.** Unless `exec`, streaming output, `rm` and shutdown also move to the API (multiplexed attach streams, exit codes), container creation and everything after it would find the daemon in two different ways, which can disagree.
- **Version negotiation** against daemons from API 1.40 up, and against Podman's compat layer (current 1.44, below).
- **Effort mismatch.** The maintainer said on #875 (2026-11-03) that Docker and Podman are leaving core. Rewriting their transport is a large investment in code that is moving out.

**C. Generate typed flags from docker/cli's YAML reference.** The keys are flag names, rendered as `--flag value`, so no mapping is needed and the CLI stays the transport. But the YAML is a docs artefact: no release asset, a lagging vendored copy (or a Go build of docker/cli at a tag), and value types that are parser names (`list`, `ulimit`, `mount`) rather than shapes, so the "types" would be mostly `string | string[]`. It buys autocomplete of flag names, little more, for a generator and a weekly job.

**D. A raw escape hatch: `runArgs: string[]`.** Appended to `docker run` after Sandcastle's flags and before the image, like `extraArgs` (#1794) on agent providers. Every flag of the user's installed CLI is reachable, with no generator, no weekly job, and no version skew. It is untyped. It covers #1814's first two asks today: `runArgs: ["--security-opt", "no-new-privileges", "--init"]`. Because pflag lets a later scalar flag win, `runArgs` must be checked for owned flags (below) at construction, the way agent config is checked for owned keys.

| Option                   | Coverage                        | Maintenance                                                | Fits the agent-config precedent?                           |
| ------------------------ | ------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------- |
| A. HostConfig → flags    | Partial; some keys have no flag | Generator, weekly job, and a hand-written mapper per key   | Shape yes, transport no: the weekly job outruns the mapper |
| B. Engine API            | Complete                        | Generator, weekly job, an HTTP client and daemon discovery | Yes, at the cost of replacing the transport                |
| C. Typed flags from YAML | Every flag; weak value types    | Generator over a docs artefact, weekly job                 | Partly                                                     |
| D. `runArgs`             | Every flag of the installed CLI | Owned-flag check only                                      | Yes: it is the `extraArgs` step, which came first          |

### Owned keys

Each of these is already a Sandcastle option or something Sandcastle sets, so a config key or `runArgs` flag for it would need rejecting, naming the option to use:

| Sandcastle option or internal                     | `docker run` flag                          | Engine API key                                                                                          |
| ------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `env` (and `HOME`)                                | `-e`, `--env`, `--env-file`                | `Config.Env`                                                                                            |
| `mounts`, worktree and git mounts, `selinuxLabel` | `-v`, `--volume`, `--mount`                | `HostConfig.Binds`, `HostConfig.Mounts`                                                                 |
| `containerUid`, `containerGid`                    | `-u`, `--user`                             | `Config.User`                                                                                           |
| `network`                                         | `--network`, `--net`                       | `HostConfig.NetworkMode`, `NetworkingConfig`                                                            |
| `groups`                                          | `--group-add`                              | `HostConfig.GroupAdd`                                                                                   |
| `capDrop`                                         | `--cap-drop`                               | `HostConfig.CapDrop`                                                                                    |
| `devices`                                         | `--device`                                 | `HostConfig.Devices`                                                                                    |
| `cpus`                                            | `--cpus`                                   | `HostConfig.NanoCpus` (the daemon rejects it alongside `CpuPeriod`/`CpuQuota`, `daemon/daemon_unix.go`) |
| `memory`                                          | `-m`, `--memory`, `--memory-swap`          | `HostConfig.Memory`, `HostConfig.MemorySwap`                                                            |
| `pidsLimit`                                       | `--pids-limit`                             | `HostConfig.PidsLimit`                                                                                  |
| worktree path (internal)                          | `-w`, `--workdir`                          | `Config.WorkingDir`                                                                                     |
| container name (internal)                         | `--name`                                   | `name` query parameter                                                                                  |
| detached start (internal)                         | `-d`, `--detach`, `-i`, `-t`, `-a`, `--rm` | `Config.Tty`, `OpenStdin`, `Attach*`, `HostConfig.AutoRemove`                                           |
| `imageName`                                       | (positional)                               | `Config.Image`                                                                                          |

Some keys aren't duplicates but can defeat Sandcastle's other options or its setup: `--privileged` and `--cap-add` against `capDrop`, `--read-only` against the writable home, `--restart`, `--entrypoint`. Agent config allows the analogous keys and leaves them to the user; the same default fits here.

`--env-file` would also answer #1814's third ask (env values on the command line), but that ask is a fix to how `runFlags` and `exec` pass env (`-e KEY` with the value in the child process's environment), whatever happens to config.

## Podman

### Options today

`PodmanOptions` (`src/sandboxes/podman.ts:38-174`, `main` `8e75d9a9`): `docker()`'s options plus `userns` (`"keep-id" | false`). It builds `podman run` inline (`src/sandboxes/podman.ts:233-300`) with the same flags plus `--userns=keep-id:uid=…,gid=…` and `--entrypoint sleep … infinity`. No upstream type is passed through.

### Upstream schema

- **libpod API.** A Swagger 2.0 document generated from annotations in the source (`pkg/api/Makefile`, `SWAGGER_OUT ?= swagger.yaml`) and published to a bucket, not to GitHub releases. `swagger-latest.yaml` tracks the main branch (updated 2026-11-28). Per-release files exist up to `swagger-v5.8.2.yaml`; there is none for any 6.x release, though `v6.2.1` shipped on 2026-11-24 ([bucket listing](https://storage.googleapis.com/storage/v1/b/libpod-master-releases/o?prefix=swagger-)). Both files read `info.version: 5.0.0`, so the document doesn't identify its own version. Pinning to a 6.x release would mean building the Swagger from a source checkout. The container-create body, `SpecGenerator`, has 125 properties in `swagger-latest.yaml` (124 in v5.8.2), including `no_new_privileges`, `init`, `selinux_opts`, `seccomp_profile_path`.
- **Docker-compatible API.** Podman serves Docker's API at current version 1.44, minimum 1.24 (`APIVersion[Compat]` in [version/version.go at v6.2.1](https://github.com/containers/podman/blob/v6.2.1/version/version.go)), with its own compat `HostConfig` (69 properties in `swagger-latest.yaml`). So a Docker type generated from 1.57 would overshoot what Podman's compat layer understands, and Podman-only features (`userns=keep-id:uid=…`) aren't in it.
- **CLI flags.** No machine-readable reference; the man page source is Markdown (`docs/source/markdown/podman-run.1.md.in`).

### Transport and owned keys

The same four options as Docker, with worse inputs for A–C (no versioned Swagger for current releases; two APIs). `runArgs` (D) works the same way. Owned flags: Docker's list, plus `--userns` (`userns`) and `--entrypoint` (set internally to `sleep`).

## Native providers: bwrap and seatbelt

`BwrapOptions` (`src/sandboxes/bwrap.ts:53-72`): `env`, `maxOutputTailChars`, `mounts`. `SeatbeltOptions` (`src/sandboxes/seatbelt.ts:51-90`): those plus `network`, `machServices`, `fsevents`. Neither tool has a configuration schema: Bubblewrap's options are defined in `bubblewrap.c` and documented in its man page source `bwrap.xml` ([containers/bubblewrap](https://github.com/containers/bubblewrap)); Seatbelt profiles are SBPL text that Sandcastle generates itself (`src/seatbeltProfile.ts`), passed to `/usr/bin/sandbox-exec`. Their options are Sandcastle's own policy (ADR 0024), not an upstream surface. **Verdict**: nothing to generate. A raw escape hatch would also be wrong here: extra `bwrap` arguments or SBPL rules can silently undo the containment ADR 0024 guarantees.

## Isolated providers: e2b, modal, daytona, vercel, sprites

The SDK of each is an optional peer dependency (`package.json:134-157`), installed in the user's project at a version the user chooses within the range. Its `.d.ts` is the most accurate type there is for the call Sandcastle makes, because it is the same version that runs. A copied, pinned type would be wrong whenever the user's installed version differs, and `tests/publicTypeDependencies.test.ts` already allows public types to import peer dependencies.

- **`e2b()`**: `E2BOptions extends Omit<SandboxOpts, "envs" | "lifecycle">` (`src/sandboxes/e2b.ts:28-38`, since #1475). The rest is spread into `Sandbox.create` (`:99-106`). `SandboxOpts` (e2b 2.62.0) includes `template`, `metadata`, `timeoutMs`, `secure`, `allowInternetAccess`, `mcp`, `network`, `iam`. This is the model to copy.
- **`modal()`**: `create?: Omit<SandboxCreateParams, "timeoutMs">` (`src/sandboxes/modal.ts:94`, since #1474), spread into `client.sandboxes.create` (`:240-247`). Pass-through, nested under `create` rather than at the top level, and `create.env` wins over the resolved env.
- **`daytona()`**: `create?: CreateSandboxFromImageParams | CreateSandboxFromSnapshotParams` (`src/sandboxes/daytona.ts:36-75`), spread into `client.create` with `envVars` merged and winning (`:261-267`). Pass-through. `CreateSandboxBaseParams` (0.227.0) includes `user`, `envVars`, `labels`, `volumes`, `networkBlockAll`, `networkAllowList`, `ttlMinutes`, `ephemeral`, `secrets`, `target`.
- **`vercel()`**: hand-copied and drifted (see [Drift](#drift-found-on-the-way)). `@vercel/sandbox` exports `CreateSandboxParams` (a union over image, source and snapshot shapes); pass-through would need it as a dev dependency and a decision on the peer range, which spans breaking renames from 1.x to 5.x (`sandboxId` → `name`, `runtime` → `image`).
- **`sprites()`**: no pass-through. `client.createSprite(name)` is called with no options (`src/sandboxes/sprites.ts:220`), though `@fly/sprites` 0.2.4 accepts `CreateSpriteOptions` (`config: SpriteConfig` with `ramMB`, `cpus`, `region`, `storageGB`; `environment`, `urlSettings`, `labels`, `waitForCapacity`, `runtime`; `dist/types.d.ts`).

Owned keys for the isolated providers are the SDK's env field (`envs`, `env`, `envVars`, `environment`) and whatever the provider sets for its own lifecycle (e2b's `lifecycle`, modal's `timeoutMs`, vercel's `persistent` default). These are removed with `Omit`, as `e2b()` does; no generator is needed.

## release/v1

`release/v1` (`bd29265f`) has typed agent config too (#1813, which carries #1808 over), so the precedent exists on both lines. Its sandbox providers' option types are the same as `main`'s for `docker()`, `podman()`, `bwrap()`, `e2b()`, `modal()`, `daytona()`, `vercel()` and `sprites()` (diff of each `…Options` interface). The differences:

- `seatbelt()` has no `network` or `fsevents` (`src/sandboxes/seatbelt.ts:51-81` on `release/v1`).
- Handles have no `interactiveExec`; `interactive()` is gone (#1058). So on `release/v1`, `runArgs` would only ever affect the `docker run`/`podman run` that `run()` starts, which is simpler.
- `DockerLifecycle.ts` is identical, so `runArgs` would port as is.
- Peer ranges are narrower: `@vercel/sandbox` `>=3.8.0 <5.0.0` (so drift item 1 doesn't apply there yet), `@daytona/sdk` `>=0.199.0 <1.0.0` (`package.json:187-193` on `release/v1`).

The conclusions are the same on both lines.

## Recommendation

Don't build a generated, weekly-synced provider config. The two conditions that made agent config work fail for every sandbox provider, in one direction or the other:

1. **Docker and Podman: add `runArgs`, not a generated config.** `runArgs?: readonly string[]` on `docker()` and `podman()`, appended to `run` after Sandcastle's flags and before the image, with each owned flag in the tables above rejected at construction with a message naming the option to use, as `assertNoOwnedConfigKeys` does. It closes #1814's `securityOpt` and `init` asks without two new options, mirrors `extraArgs`, and needs no generator, no weekly job and no transport rewrite. Update `.out-of-scope/docker-provider-bespoke-options.md` to say per-flag options stay out of scope _because_ `runArgs` covers them.
2. **Fix env-on-the-command-line separately**, as a patch to `runFlags`, `podman()` and both `exec` paths: `-e KEY` with the values in the child process's environment. It is a security fix, not a config feature.
3. **Isolated providers: pass the installed SDK's types through, with no generator.** Keep `e2b()`, `modal()` and `daytona()` as they are; move `vercel()` to `Omit<CreateSandboxParams, …>` and fix the `runtime` drift; add a pass-through to `sprites()`. Omit each SDK's env key so env has one home.
4. **Native providers: no change.**
5. **Revisit the Engine API (option B) only if Docker stays in core and users need `HostConfig` keys that have no flag.** At that point, generating `HostConfig` from the pinned `openapi.yaml` with the agent-config generator is straightforward; the transport is the cost.

## Decisions for the maintainer

1. Sandcastle doesn't build a generated, weekly-synced `config` for any sandbox provider. Yes?
2. `docker()` and `podman()` get `runArgs?: readonly string[]`, appended after Sandcastle's own `run` flags and before the image, and that answers #1814's `securityOpt` and `init`. Yes?
3. `runArgs` throws at construction on a flag Sandcastle owns (`-e`/`--env`/`--env-file`, `-v`/`--volume`/`--mount`, `-u`/`--user`, `--network`, `--group-add`, `--cap-drop`, `--device`, `--cpus`, `-m`/`--memory`/`--memory-swap`, `--pids-limit`, `-w`/`--workdir`, `--name`, `-d`/`-i`/`-t`/`-a`/`--rm`, and for Podman `--userns` and `--entrypoint`), and allows everything else, including `--privileged`. Yes?
4. `runArgs` is a plain array, not a function: unlike `extraArgs`, it is used once per sandbox, not once per iteration. Yes?
5. `.out-of-scope/docker-provider-bespoke-options.md` is updated to point at `runArgs`, and stays in force for typed per-flag options. Yes?
6. Keeping env values off the `docker run`, `podman run` and `exec` command lines is a separate patch-level fix, not part of provider config. Yes?
7. Isolated providers take the installed SDK's own option types (`Omit<…>` of the SDK's create params), not pinned generated copies: `vercel()` moves to that and drops `runtime`, and `sprites()` gains it. Yes?
8. Each SDK pass-through omits the SDK's env key (`env`, `envVars`, `environment`), so `env` is the only way to set sandbox env, changing `modal()`'s and `daytona()`'s current precedence. Yes?
9. `bwrap()` and `seatbelt()` get neither a config nor a raw escape hatch. Yes?
10. Creating containers through the Engine API is out of scope for now, revisited only if Docker stays in core and a needed `HostConfig` key has no CLI flag. Yes?
11. All of the above lands on `main` and `release/v1` alike. Yes?
