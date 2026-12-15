# `@ai-hero/sandcastle/sandboxes/docker`

The Docker sandbox provider, its options, and the helpers it exports. [Sandbox provider](./pieces-of-a-run.md#sandbox-provider) explains what a sandbox provider is.

## `docker()`

```ts
// #region imports
import type { SandboxProvider } from "@ai-hero/sandcastle";
import type { DockerOptions } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion
declare function docker(options?: DockerOptions): SandboxProvider;
// #region checked against the source
import type { docker as source } from "@ai-hero/sandcastle/sandboxes/docker";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof docker, typeof source>;
// #endregion
```

Returns a bind-mount sandbox provider that runs the agent in a Docker container. Pass it as the `sandbox` option of [`run()`](./run.md).

- `options`: a [`DockerOptions`](#dockeroptions).

Each sandbox is a new container named `sandcastle-<uuid>`, started from the image that `imageName` names. The container runs as `containerUid:containerGid`, with `HOME` set to `/home/agent`. The repo, or its worktree, is mounted at `/home/agent/workspace`. An `exec` with `sudo: true` runs as the container's root user, so the image needs no `sudo` binary. Closing the sandbox removes the container. The process exiting, or receiving `SIGINT` or `SIGTERM`, removes it too, and so does the process alone being killed (`SIGKILL`, the OOM killer, a crash, a closed terminal): before it starts the container, `docker()` starts a small watcher process on the host (`sh`, or `node` on Windows), which removes the container once your process is gone, and exits when the sandbox closes. If the whole service or job is killed (a systemd unit stopped with `SIGKILL`, a killed CI job), the watcher goes with it and the container can be left behind: list leftovers with `docker ps -a --filter name=sandcastle-` and remove them with `docker rm -f`.

`docker()` throws:

- when a `mounts` entry's `hostPath` doesn't exist;
- when a `mounts` entry is a file whose `sandboxPath` sits in a directory outside `/home/agent`.

Creating a sandbox rejects:

- when the `docker` CLI isn't installed or isn't on `PATH`;
- when the CLI can't reach the Docker engine, such as when it isn't running;
- when the image isn't built: build it with [`sandcastle docker build-image`](./cli.md#sandcastle-docker-build-image);
- when the image's `USER` is a numeric UID other than `containerUid`.

Each error names its cause. Any other failure of `docker image inspect` rejects with the engine's own message.

See [Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image) for the image's lifecycle.

## `DockerOptions`

```ts
// #region imports
import type { MountConfig } from "@ai-hero/sandcastle";
import type { LinuxCapability } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion
interface DockerOptions {
  readonly imageName?: string;
  readonly containerUid?: number;
  readonly containerGid?: number;
  readonly selinuxLabel?: "z" | "Z" | false;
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
import type { DockerOptions as Source } from "@ai-hero/sandcastle/sandboxes/docker";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<DockerOptions, Source>;
// #endregion
```

The options of [`docker()`](#docker). Every field is optional.

| Option               | Default                                   | What it does                                                                                                                                                                                                                                                      |
| -------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `imageName`          | [`defaultImageName()`](#defaultimagename) | The image each container starts from.                                                                                                                                                                                                                             |
| `containerUid`       | the host's UID, or `1000`                 | The UID of the image's `agent` user. It must match the UID the image was built with.                                                                                                                                                                              |
| `containerGid`       | the host's GID, or `1000`                 | The GID of the image's `agent` user. It must match the GID the image was built with.                                                                                                                                                                              |
| `selinuxLabel`       | `"z"`                                     | The SELinux label on every bind mount: `"z"` shares it, `"Z"` keeps it private to this container, `false` sets none. It has no effect on a host without SELinux.                                                                                                  |
| `mounts`             | none                                      | Extra host paths to bind-mount, each a [`MountConfig`](./option-types.md#mountconfig). A tilde in `hostPath` expands to your home directory. A relative `hostPath` resolves from `process.cwd()`. A relative `sandboxPath` resolves from `/home/agent/workspace`. |
| `env`                | none                                      | Environment variables for the sandbox, merged at launch with the env from `.sandcastle/.env` and the agent provider's env ([Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env)).                                                                    |
| `network`            | Docker's default bridge network           | The network to attach the container to, or several: one `--network` flag each.                                                                                                                                                                                    |
| `groups`             | none                                      | Supplementary groups for the container user, by name or GID: one `--group-add` flag each.                                                                                                                                                                         |
| `capDrop`            | none: Docker's default capabilities       | Linux capabilities to drop, each a [`LinuxCapability`](#linuxcapability): one `--cap-drop` flag each.                                                                                                                                                             |
| `devices`            | none                                      | Host devices to expose, each in `host[:container[:permissions]]` form: one `--device` flag each.                                                                                                                                                                  |
| `maxOutputTailChars` | `65536`                                   | How many characters of each streamed output stream an `exec` keeps for its [`ExecResult`](./sandbox-provider-api.md#execresult). The `onLine` callback still receives every line.                                                                                 |
| `cpus`               | no limit                                  | The CPUs the container may use, as `--cpus`. Fractions such as `1.5` are allowed.                                                                                                                                                                                 |
| `memory`             | no limit                                  | The container's memory cap, such as `"2g"`, as `--memory`. It also sets `--memory-swap` to the same value, so the container gets no swap.                                                                                                                         |
| `pidsLimit`          | no limit                                  | The most processes the container may run, as `--pids-limit`.                                                                                                                                                                                                      |
| `runArgs`            | none                                      | More `docker run` flags, for the ones Sandcastle has no option for. They go after Sandcastle's own flags and before the image, as they are.                                                                                                                       |

A flag in `runArgs` that Sandcastle sets itself, or has an option for, throws when you call [`docker()`](#docker), and the error names the option to use instead. Those flags are `-e`, `--env`, `--env-file`, `-v`, `--volume`, `--mount`, `-u`, `--user`, `--network`, `--net`, `--group-add`, `--cap-drop`, `--device`, `--cpus`, `-m`, `--memory`, `--memory-swap`, `--pids-limit`, `-w`, `--workdir`, `--name`, `-d`, `--detach`, `-i`, `--interactive`, `-t`, `--tty`, `-a`, `--attach` and `--rm`, in any form (`--name=x`, `-it`). Every other flag passes through unchecked, including ones that weaken the container, such as `--privileged` or `--cap-add`:

```ts
// #region imports
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const sandbox = docker({
  // No process can gain privileges through setuid binaries or file
  // capabilities, and an init process runs as PID 1 to reap zombies.
  runArgs: ["--security-opt", "no-new-privileges", "--init"],
});
```

`-p` passes through the same way, so `runArgs` can publish a container port. Bind it to `127.0.0.1` to keep it off other machines on your network:

```ts
// #region imports
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const sandbox = docker({
  runArgs: ["-p", "127.0.0.1:3000:3000"],
});
```

[Containment](./kinds-of-sandbox.md#containment) compares what a container protects against with the other kinds of sandbox.

## `defaultImageName()`

```ts
declare function defaultImageName(repoDir: string): string;
// #region checked against the source
import type { defaultImageName as source } from "@ai-hero/sandcastle/sandboxes/docker";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<typeof defaultImageName, typeof source>;
// #endregion
```

Returns the image name [`docker()`](#docker) uses when `imageName` is unset: `sandcastle:<dir>`, where `<dir>` is the last segment of `repoDir`.

- `repoDir`: a path to the repo. Trailing `/` and `\` separators are ignored.
- Returns `sandcastle:<dir>`, with `<dir>` lowercased and each character outside `a-z`, `0-9`, `_`, `.` and `-` replaced by `-`. An empty `<dir>` becomes `local`.

[`sandcastle docker build-image`](./cli.md#sandcastle-docker-build-image) builds the same name by default. See [Build-image and remove-image](./kinds-of-sandbox.md#build-image-and-remove-image).

## `LinuxCapability`

```ts
type LinuxCapability =
  | "ALL"
  // #region every capability Docker knows, without the CAP_ prefix
  | "AUDIT_CONTROL"
  | "AUDIT_READ"
  | "AUDIT_WRITE"
  | "BLOCK_SUSPEND"
  | "BPF"
  | "CHECKPOINT_RESTORE"
  | "CHOWN"
  | "DAC_OVERRIDE"
  | "DAC_READ_SEARCH"
  | "FOWNER"
  | "FSETID"
  | "IPC_LOCK"
  | "IPC_OWNER"
  | "KILL"
  | "LEASE"
  | "LINUX_IMMUTABLE"
  | "MAC_ADMIN"
  | "MAC_OVERRIDE"
  | "MKNOD"
  | "NET_ADMIN"
  | "NET_BIND_SERVICE"
  | "NET_BROADCAST"
  | "NET_RAW"
  | "PERFMON"
  | "SETFCAP"
  | "SETGID"
  | "SETPCAP"
  | "SETUID"
  | "SYS_ADMIN"
  | "SYS_BOOT"
  | "SYS_CHROOT"
  | "SYS_MODULE"
  | "SYS_NICE"
  | "SYS_PACCT"
  | "SYS_PTRACE"
  | "SYS_RAWIO"
  | "SYS_RESOURCE"
  | "SYS_TIME"
  | "SYS_TTY_CONFIG"
  | "SYSLOG"
  | "WAKE_ALARM";
// #endregion
// #region checked against the source
import type { LinuxCapability as Source } from "@ai-hero/sandcastle/sandboxes/docker";
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
true satisfies Same<LinuxCapability, Source>;
// #endregion
```

A Linux capability that [`DockerOptions`](#dockeroptions)' `capDrop` can drop. Names omit the `CAP_` prefix, as `docker run` takes them, so a misspelt name is a type error. `"ALL"` drops every capability, and `"NET_RAW"` drops raw sockets, which `ping` needs. See [Containment](./kinds-of-sandbox.md#containment) for what a container protects against.
