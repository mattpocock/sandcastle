# `@ai-hero/sandcastle/sandboxes/podman`

The Podman sandbox provider, its options, and the helpers it exports. [Sandbox provider](./pieces-of-a-run.md#sandbox-provider) explains what a sandbox provider is.

## `podman()`

```ts
// #region imports
import type { SandboxProvider } from "@ai-hero/sandcastle";
import type { PodmanOptions } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion
declare function podman(options?: PodmanOptions): SandboxProvider;
// #region checked against the source
import type { podman as source } from "@ai-hero/sandcastle/sandboxes/podman";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof podman, typeof source>;
// #endregion
```

Returns a bind-mount sandbox provider that runs the agent in a Podman container. Pass it as the `sandbox` option of [`run()`](./run.md).

- `options`: a [`PodmanOptions`](#podmanoptions).

Each sandbox is a new container started from the image that `imageName` names, with `HOME` set to `/home/agent`. The repo, or its worktree, is mounted at `/home/agent/workspace`. An `exec` with `sudo: true` runs as the container's root user, so the image needs no `sudo` binary. Closing the sandbox removes the container. The process exiting, or receiving `SIGINT` or `SIGTERM`, removes it too, and so does the process alone being killed (`SIGKILL`, the OOM killer, a crash, a closed terminal): before it starts the container, `podman()` starts a small watcher process on the host (`sh`, or `node` on Windows), which removes the container once your process is gone, and exits when the sandbox closes. If the whole service or job is killed (a systemd unit stopped with `SIGKILL`, a killed CI job), the watcher goes with it and the container can be left behind: list leftovers with `podman ps -a --filter name=sandcastle-` and remove them with `podman rm -f`.

`podman()` throws:

- when a `mounts` entry's `hostPath` doesn't exist;
- when a `mounts` entry is a file whose `sandboxPath` sits in a directory outside `/home/agent`.

Creating a sandbox rejects:

- on macOS and Windows, when Podman Machine isn't running;
- when the `podman` CLI isn't installed or isn't on `PATH`;
- when the CLI can't reach the Podman engine, such as when it isn't running;
- when the image isn't built: build it with [`sandcastle podman build-image`](./cli.md#sandcastle-podman-build-image).

Each error names its cause. Any other failure of `podman image inspect` rejects with the engine's own message.

See [Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image) for the image's lifecycle.

## `PodmanOptions`

```ts
// #region imports
import type { MountConfig } from "@ai-hero/sandcastle";
import type { LinuxCapability } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion
interface PodmanOptions {
  readonly imageName?: string;
  readonly selinuxLabel?: "z" | "Z" | false;
  readonly userns?: "keep-id" | false;
  readonly containerUid?: number;
  readonly containerGid?: number;
  readonly mounts?: readonly MountConfig[];
  readonly env?: Record<string, string>;
  readonly network?: string | readonly string[];
  readonly groups?: readonly (string | number)[];
  readonly capDrop?: readonly LinuxCapability[];
  readonly devices?: readonly string[];
  readonly maxOutputTailChars?: number;
  readonly cpus?: number;
  readonly memory?: string;
  readonly pidsLimit?: number;
  readonly runArgs?: readonly string[];
}
// #region checked against the source
import type { PodmanOptions as Source } from "@ai-hero/sandcastle/sandboxes/podman";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<PodmanOptions, Source>;
// #endregion
```

The options of [`podman()`](#podman). Every field is optional.

| Option               | Default                                   | What it does                                                                                                                                                                                                                                                      |
| -------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `imageName`          | [`defaultImageName()`](#defaultimagename) | The image each container starts from.                                                                                                                                                                                                                             |
| `selinuxLabel`       | `"z"`                                     | The SELinux label on every bind mount: `"z"` shares it, `"Z"` keeps it private to this container, `false` sets none. It has no effect on a host without SELinux.                                                                                                  |
| `userns`             | `"keep-id"`                               | The user namespace for rootless Podman. `"keep-id"` maps your host user to `containerUid` and `containerGid`. Set `false` for rootful Podman.                                                                                                                     |
| `containerUid`       | `1000`                                    | The UID of the image's `agent` user. It must match the UID in the `Containerfile`.                                                                                                                                                                                |
| `containerGid`       | `1000`                                    | The GID of the image's `agent` user. It must match the GID in the `Containerfile`.                                                                                                                                                                                |
| `mounts`             | none                                      | Extra host paths to bind-mount, each a [`MountConfig`](./option-types.md#mountconfig). A tilde in `hostPath` expands to your home directory. A relative `hostPath` resolves from `process.cwd()`. A relative `sandboxPath` resolves from `/home/agent/workspace`. |
| `env`                | none                                      | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)).                                                                    |
| `network`            | Podman's default network                  | The network to attach the container to, or several: one `--network` flag each.                                                                                                                                                                                    |
| `groups`             | none                                      | Supplementary groups for the container user, by name or GID: one `--group-add` flag each.                                                                                                                                                                         |
| `capDrop`            | none: Podman's default capabilities       | Linux capabilities to drop, each a [`LinuxCapability`](#linuxcapability): one `--cap-drop` flag each. Podman's defaults already leave out `NET_RAW` and `MKNOD`, so dropping those changes nothing.                                                               |
| `devices`            | none                                      | Host devices to expose, each in `host[:container[:permissions]]` form: one `--device` flag each.                                                                                                                                                                  |
| `maxOutputTailChars` | `65536`                                   | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.                                                                                 |
| `cpus`               | no limit                                  | The CPUs the container may use, as `--cpus`. Fractions such as `1.5` are allowed.                                                                                                                                                                                 |
| `memory`             | no limit                                  | The container's memory cap, such as `"2g"`, as `--memory`. It also sets `--memory-swap` to the same value, so the container gets no swap.                                                                                                                         |
| `pidsLimit`          | no limit                                  | The most processes the container may run, as `--pids-limit`.                                                                                                                                                                                                      |
| `runArgs`            | none                                      | More `podman run` flags, for the ones Sandcastle has no option for. They go after Sandcastle's own flags and before the image, as they are.                                                                                                                       |

A flag in `runArgs` that Sandcastle sets itself, or has an option for, throws when you call [`podman()`](#podman), and the error names the option to use instead. Those flags are `-e`, `--env`, `--env-file`, `-v`, `--volume`, `--mount`, `-u`, `--user`, `--network`, `--net`, `--group-add`, `--cap-drop`, `--device`, `--cpus`, `-m`, `--memory`, `--memory-swap`, `--pids-limit`, `-w`, `--workdir`, `--name`, `-d`, `--detach`, `-i`, `--interactive`, `-t`, `--tty`, `-a`, `--attach`, `--rm`, `--userns` and `--entrypoint`, in any form (`--name=x`, `-it`). Every other flag passes through unchecked, including ones that weaken the container, such as `--privileged` or `--cap-add`:

```ts
// #region imports
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

const sandbox = podman({
  // No process can gain privileges through setuid binaries or file
  // capabilities, and an init process runs as PID 1 to reap zombies.
  runArgs: ["--security-opt", "no-new-privileges", "--init"],
});
```

`-p` passes through the same way, so `runArgs` can publish a container port. Bind it to `127.0.0.1` to keep it off other machines on your network:

```ts
// #region imports
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

const sandbox = podman({
  runArgs: ["-p", "127.0.0.1:3000:3000"],
});
```

[Containment](./kinds-of-sandbox.md#containment) compares what a container protects against with the other kinds of sandbox.

## `defaultImageName()`

```ts
declare function defaultImageName(repoDir: string): string;
// #region checked against the source
import type { defaultImageName as source } from "@ai-hero/sandcastle/sandboxes/podman";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof defaultImageName, typeof source>;
// #endregion
```

Returns the image name [`podman()`](#podman) uses when `imageName` is unset. It is the same function as the Docker entry point's [`defaultImageName()`](./sandboxes-docker.md#defaultimagename), which describes the name it returns. See [Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image).

## `LinuxCapability`

```ts
// #region imports
import type { LinuxCapability as DockerLinuxCapability } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion
type LinuxCapability = DockerLinuxCapability;
// #region checked against the source
import type { LinuxCapability as Source } from "@ai-hero/sandcastle/sandboxes/podman";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<LinuxCapability, Source>;
// #endregion
```

A Linux capability that [`PodmanOptions`](#podmanoptions)' `capDrop` can drop. It is the same type as the Docker entry point's [`LinuxCapability`](./sandboxes-docker.md#linuxcapability), which lists every name. See [Containment](./kinds-of-sandbox.md#containment).
