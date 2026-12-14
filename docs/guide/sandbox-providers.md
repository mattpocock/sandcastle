# Sandbox providers

The `sandbox` option on `run()` and `createSandbox()` accepts any [sandbox provider](./glossary.md#sandbox-provider), including `noSandbox()`: opt in to running the [agent](./glossary.md#agent) directly on the [host](./glossary.md#host) when isolation is undesired. Built-in providers:

| Provider   | Import path                                | Type                | Accepted by                |
| ---------- | ------------------------------------------ | ------------------- | -------------------------- |
| Bubblewrap | `@ai-hero/sandcastle/sandboxes/bwrap`      | Native (bind-mount) | `run()`, `createSandbox()` |
| Seatbelt   | `@ai-hero/sandcastle/sandboxes/seatbelt`   | Native (bind-mount) | `run()`, `createSandbox()` |
| Docker     | `@ai-hero/sandcastle/sandboxes/docker`     | Bind-mount          | `run()`, `createSandbox()` |
| Podman     | `@ai-hero/sandcastle/sandboxes/podman`     | Bind-mount          | `run()`, `createSandbox()` |
| E2B        | `@ai-hero/sandcastle/sandboxes/e2b`        | Isolated            | `run()`, `createSandbox()` |
| Modal      | `@ai-hero/sandcastle/sandboxes/modal`      | Isolated            | `run()`, `createSandbox()` |
| Sprites    | `@ai-hero/sandcastle/sandboxes/sprites`    | Isolated            | `run()`, `createSandbox()` |
| Vercel     | `@ai-hero/sandcastle/sandboxes/vercel`     | Isolated            | `run()`, `createSandbox()` |
| No-sandbox | `@ai-hero/sandcastle/sandboxes/no-sandbox` | None                | `run()`, `createSandbox()` |

[Worktree](./glossary.md#worktree) methods (`wt.run()`, `wt.createSandbox()`) accept the same providers as their top-level counterparts.

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

// Pick the native sandbox for this OS, so one main.ts works on macOS and Linux:
const sandbox = process.platform === "darwin" ? seatbelt() : bwrap();

// Native, Docker, Podman, and Vercel providers are interchangeable in run() and createSandbox():
await run({
  agent: claudeCode("opus"),
  sandbox,
  prompt: "...",
});

// No-sandbox runs the agent directly on the host, accepted by run() and
// createSandbox(). Skips isolation entirely:
await run({
  agent: claudeCode("opus"),
  sandbox: noSandbox(),
  prompt: "...",
  cwd: "/path/to/other-repo", // optional: defaults to process.cwd()
});
```

You can also [create your own provider](#custom-sandbox-providers) using `createBindMountSandboxProvider` or `createIsolatedSandboxProvider`.

## Native sandboxes: `bwrap()` and `seatbelt()`

A native [sandbox](./glossary.md#sandbox) contains the agent with your OS's own process sandbox instead of a container: Bubblewrap on Linux and WSL2, Seatbelt on macOS. There's no image to build and no daemon to run. Each `exec` is a fresh sandboxed process that runs your host's own tools, read-only.

- **Files.** The agent can write only the repo (or its worktree), the git dirs Sandcastle mounts, a private temp dir and a private home. Your home directory, SSH keys, agent logins and other repos are hidden. The repo appears at its real host path, as it does under `noSandbox()`.
- **Toolchain.** Every directory on your host `PATH` is readable, plus the install root of each executable symlinked from one, so a `claude` in `~/.local/bin` or an nvm-installed `codex` just works. The install root is the executable's package when it's installed under a `node_modules` dir, and otherwise only the executable's own directory, so an `npm link`ed checkout isn't exposed. A `PATH` entry equal to your home directory or an ancestor of it, and an install root holding a `.git`, are never mounted. Add other paths with `mounts`. On macOS, `seatbelt()` also makes the active developer dir readable, so `/usr/bin/git` and the other Xcode shims work: `DEVELOPER_DIR` from the sandbox's env, else the one `xcode-select` points at, else what `xcode-select -p` prints. When that's inside an Xcode.app, the app's whole `Contents` dir is readable, since Xcode's shims run its `xcodebuild`.
- **Logins.** Each sandbox gets a fresh private home, removed on close, so the agent can't use the logins stored in your home directory: `~/.claude`, `~/.codex`, `~/.config/gh`. `seatbelt()` doesn't promise to keep the agent away from your macOS Keychain, so don't rely on it for that. Put the agent's login in `.sandcastle/.env` (`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` and so on), and a `GH_TOKEN` there for `gh`. Your git identity is still copied in, so commits carry your name.
- **Env.** The agent sees only the env vars Sandcastle passes in, plus `PATH`, `HOME` and `TMPDIR`. `seatbelt()` also sets `CLAUDE_CODE_TMPDIR` to the private temp dir, since Claude Code ignores `TMPDIR` and `/tmp` isn't writable, and `xcrun_db` to a file there, since the Xcode shims cache their lookups in your user temp dir instead; set either in the env to override. And since macOS's `mktemp` ignores `TMPDIR` too, `seatbelt()` puts a small `mktemp` first on `PATH` that adds `-p "$TMPDIR"` when a call names neither a dir nor a template, so plain `mktemp`, `mktemp -d` and `mktemp -t foo` work. A script that calls `/usr/bin/mktemp` by its full path skips it, so give that call `-p "$TMPDIR"` itself.
- **Processes.** The agent can't signal your processes, and every process it started is killed when the sandbox closes. Under `seatbelt()`, a process that leaves its process group (by calling `setsid` or `setpgid`) is the exception: see [Containment](#containment).
- **Network.** Open, including your host's localhost.
- **No root.** `exec` and hooks with `sudo: true` reject, pointing to `docker()`. There's no image to install system packages into, so install them on your host.

Both take the same small set of options:

```typescript
bwrap({
  env: { MY_VAR: "value" }, // merged at launch, like docker()'s env
  mounts: [
    // Each path appears at its own host path inside the sandbox, so
    // sandboxPath must equal hostPath. readonly defaults to false.
    { hostPath: "/opt/my-tool-cache", sandboxPath: "/opt/my-tool-cache" },
    {
      hostPath: "/home/me/shared-config",
      sandboxPath: "/home/me/shared-config",
      readonly: true,
    },
  ],
  maxOutputTailChars: 65_536, // same as docker()'s
});
```

Constructing a native provider checks, once per process, that your machine can run it. If it can't, it throws `NativeSandboxUnavailableError`, with a `fixCommand` when there's one to run. It throws before any worktree exists, and it never falls back to running the agent unsandboxed.

```typescript
import { NativeSandboxUnavailableError } from "@ai-hero/sandcastle";

try {
  bwrap();
} catch (error) {
  if (error instanceof NativeSandboxUnavailableError) {
    console.error(error.message); // why, in plain words
    console.error(error.fixCommand); // e.g. "sudo apt install bubblewrap", or undefined
  }
}
```

**`bwrap()` on Linux.** It needs `bwrap` on `PATH`; the error gives your distro's install command if it's missing. Ubuntu 24.04 and later block the unprivileged user namespaces Bubblewrap needs with AppArmor. The error says so, and its `fixCommand` gives `bwrap` an AppArmor profile that allows them:

```bash
printf 'abi <abi/4.0>,\ninclude <tunables/global>\nprofile bwrap %s flags=(unconfined) {\n  userns,\n}\n' "$(command -v bwrap)" \
  | sudo tee /etc/apparmor.d/bwrap >/dev/null && sudo apparmor_parser -r /etc/apparmor.d/bwrap
```

Or, more bluntly, allow user namespaces for every program: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.

**`bwrap()` on Windows.** Run Sandcastle inside [WSL2](https://learn.microsoft.com/windows/wsl/install) and use `bwrap()`, with your repo on the Linux filesystem (ext4, for example `~/code/my-repo`), not under `/mnt/c`. Inside the sandbox, `/mnt`, `/run/WSL` and `WSL_INTEROP` are hidden, so the agent can't run a Windows `.exe`.

**`seatbelt()` on macOS.** It needs macOS 14 or later and runs the system `/usr/bin/sandbox-exec`, so there's nothing to install. macOS refuses to nest Seatbelt sandboxes, so `seatbelt()` can't start inside another one; the error says so.

**Mach services under `seatbelt()`.** By default a sandbox may register no Mach services and may look up only a short list of system ones. `machServices` allows more: `register` for services the sandbox registers itself, and `lookup` for services it connects to. A name ending in `*` is a prefix. A bare `"*"` isn't allowed, and neither is a name with quotes, parens or whitespace. This option widens Mach access only, not file or network access, and the profile's container-engine and git-file denies still win.

Headless Chromium (Playwright, Puppeteer, `chrome-headless-shell`) registers its own Mach service at startup, so by default it fails with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`. This setup lets it run:

```typescript
seatbelt({
  machServices: {
    // Chromium registers its own services…
    register: ["org.chromium.*"],
    // …and its child processes look up the rendezvous one.
    lookup: ["org.chromium.Chromium.MachPortRendezvousServer.*"],
  },
  // The browser must be readable: in the worktree, or mounted read-only.
  mounts: [{ hostPath: browsers, sandboxPath: browsers, readonly: true }],
});
```

Run the browser with `--no-sandbox`, because macOS refuses to nest Seatbelt sandboxes. This setup has been tested with headless Chromium only, not with headed Chrome or other browsers.

**Agents' own sandboxes.** The native sandbox is the containment layer, and Sandcastle already runs agents with their permission checks skipped, so turn off the agent's own sandboxing. An agent can't apply its own Seatbelt sandbox inside `seatbelt()`, because macOS refuses to nest them. Inside `bwrap()`, whether an agent's own Bubblewrap sandbox can start depends on your kernel.

## E2B: `e2b()`

`e2b()` runs the agent in an [E2B](https://e2b.dev) sandbox, a Firecracker microVM. Install the SDK (`npm install e2b`; it needs Node 22.19 or later) and set `E2B_API_KEY` in your shell, or pass the `apiKey` option. Don't put the key in `.sandcastle/.env`: the keys declared there are forwarded into the sandbox.

E2B's default template has no agent CLI. Its prebuilt `claude` and `codex` templates ship one:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";

await run({
  agent: claudeCode("opus"),
  sandbox: e2b({ template: "claude" }),
  prompt: "...",
});
```

`e2b()` accepts the installed SDK's `Sandbox.create()` options (`template`, `timeoutMs`, `apiKey`, `metadata`, `network`, ...) except `envs` and `lifecycle`, which the provider sets: pass either and `e2b()` throws, naming the option to use. The repo lands in `$HOME/workspace`. Each sandbox is killed on `close()`, or when `timeoutMs` (default 30 minutes) runs out, so the timeout must cover setup, the agent run and syncing the commits back. E2B's free Hobby plan caps a sandbox at 1 hour. The handle's `sandboxId` is the E2B sandbox id.

Sandcastle names itself in the `User-Agent` of E2B API requests, as `ai-hero-sandcastle/<version>`. The E2B SDK stores this process-wide, so once a sandbox is created, your own E2B calls in the same process carry it too. A `User-Agent` passed in `headers` replaces it.

## Fly.io Sprites: `sprites()`

`sprites()` runs each sandbox in a new [Fly.io Sprite](https://fly.io/sprites), a Linux microVM. It's an isolated provider: Sandcastle copies the repo in at `/home/sprite/workspace` and brings the agent's commits back out. Install the SDK alongside Sandcastle:

```bash
npm install @fly/sprites
```

- **Auth.** Put a Sprites token in `SPRITES_TOKEN` (in `.sandcastle/.env` or your shell). `SPRITE_TOKEN`, the name the Sprites CLI uses, works too. The `token` option wins over both.
- **Node 24.** `@fly/sprites` asks for Node 24 or later on the host.
- **Image.** Sprites have one base image, with `git`, Node and the `claude` CLI already installed. Install any other agent's CLI in an `onSandboxReady` hook.
- **Teardown.** A Sprite keeps running until it's deleted. `close()` deletes it, and so does a failed setup. If the process is interrupted (`SIGINT`/`SIGTERM`) or exits without closing the sandbox, Sandcastle deletes the Sprite from a background process.
- **Size and region.** `create` passes the installed SDK's `createSprite()` options through, such as `config: { ramMB, cpus, region, storageGB }`, `labels` and `waitForCapacity`. It doesn't take `environment`: set env with `env`. Sandcastle names each Sprite itself.
- **`sandboxId`** is the Sprite's name, which the Sprites CLI and API take.
- **`sudo: true`** uses the Sprite's own passwordless `sudo`.

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";

await run({
  agent: claudeCode("opus"),
  sandbox: sprites({
    env: { MY_VAR: "value" }, // merged at launch, like docker()'s env
  }),
  prompt: "...",
});
```

## Modal: `modal()`

`modal()` runs the agent in a [Modal](https://modal.com) sandbox. Install the SDK, an optional peer dependency, and give it a Modal token: `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` (from `modal token new` or the dashboard), or the `tokenId` and `tokenSecret` options, which win. With neither, the SDK reads `~/.modal.toml`.

```bash
npm install modal
```

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";

await run({
  agent: claudeCode("opus"),
  sandbox: modal(),
  prompt: "...",
});
```

- **Image.** Modal has no default image, so `modal()` builds one: `node:24-bookworm` (Node LTS, `git`, `tar`) with Claude Code installed. Modal builds it once and caches it. Pass `image` to use your own: a registry tag such as `"node:24-bookworm"`, or a Modal `Image`. It needs `sh` and `git`; install other agents' CLIs in it, or in an `onSandboxReady` hook.
- **Root.** Modal runs every command as root, whatever the image's `USER`, so `sudo: true` changes nothing. `modal()` sets `IS_SANDBOX=1`, which Claude Code needs before it skips its permission checks as root.
- **Lifetime.** A sandbox lives for at most `timeoutMs`, an hour by default (Modal's own default is 5 minutes, and its limit is 24 hours). Modal can't extend it after create, so set it above your longest run. `close()` terminates the sandbox.
- **Other options.** Sandboxes go in the Modal App named by `appName` (default `"sandcastle"`), created if missing. `create` passes the installed SDK's other `sandboxes.create()` options through, such as `cpu`, `memoryMiB` and `regions`. It doesn't take `env` (set env with `env`) or `timeoutMs` (the top-level `timeoutMs` above): pass either and `modal()` throws, naming the option to use.
- **`sandboxId`** is the Modal sandbox id (`sb-…`). Reattach with `modal.sandboxes.fromId(<sandboxId>)` from the `modal` SDK, then `terminate()`. Some accounts' sandboxes don't appear in `sandboxes.list()`, so keep the id.
- **Host.** The `modal` SDK needs Node 22 or later.

## Vercel: `vercel()`

`vercel()` runs the agent in a [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox), a Firecracker microVM. Install the SDK alongside Sandcastle. Sandcastle supports `@vercel/sandbox` 3.8 and later, up to 4.x; 4.x needs Node 22.19 or later.

```bash
npm install @vercel/sandbox
```

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";

await run({
  agent: claudeCode("opus"),
  sandbox: vercel({ resources: { vcpus: 4 } }),
  prompt: "...",
});
```

- **Auth.** Set `VERCEL_TOKEN` with `VERCEL_TEAM_ID` and `VERCEL_PROJECT_ID`, or pass the `token`, `teamId` and `projectId` options, which win. With no token, the SDK uses Vercel's OIDC token (`VERCEL_OIDC_TOKEN`).
- **Options.** `vercel()` takes the installed SDK's own `Sandbox.create()` params, typed by the version you install: `image`, `source`, `resources`, `ports`, `timeout`, `networkPolicy`, `region` and the rest. Set env with `env`. `persistent` defaults to `false`, so stopping a sandbox leaves no snapshot behind.
- **Image.** Omit `image` to get Vercel's default, `vercel/sandbox/universal`, which ships the `claude` CLI. `runtime` (such as `"node24"`) also picks one, though `@vercel/sandbox` 4.x marks it deprecated in favour of `image`. Install other agents' CLIs in an `onSandboxReady` hook.
- **`sandboxId`** is the sandbox's name: pass it to the SDK's `Sandbox.get()`, then call `stop()`.

## Docker and Podman: extra `run` flags

`docker()` and `podman()` have an option for the common `docker run` and `podman run` settings: `env`, `mounts`, `network`, `groups`, `capDrop`, `devices`, `cpus`, `memory` and `pidsLimit` (see the [`run()` reference](./run.md)). For any other flag, pass `runArgs`. Its flags go on `run` as is, after Sandcastle's own and before the image:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

await run({
  agent: claudeCode("opus"),
  sandbox: docker({
    capDrop: ["ALL"],
    // No process can gain privileges through setuid binaries or file
    // capabilities, and an init process runs as PID 1 to reap zombies.
    runArgs: ["--security-opt", "no-new-privileges", "--init"],
  }),
  prompt: "...",
});
```

A flag Sandcastle sets itself, or has an option for, throws when you call `docker()` or `podman()`, and the error names the option to use instead. Those are `-e`, `--env`, `--env-file`, `-v`, `--volume`, `--mount`, `-u`, `--user`, `--network`, `--group-add`, `--cap-drop`, `--device`, `--cpus`, `-m`, `--memory`, `--memory-swap`, `--pids-limit`, `-w`, `--workdir`, `--name`, `-d`, `-i`, `-t`, `-a` and `--rm`, plus `--userns` and `--entrypoint` for `podman()`, in any form (`--name=x`, `-it`). Every other flag passes through unchecked, including ones that weaken the container, such as `--privileged` or `--cap-add`.

## Docker and Podman: when the container goes

Closing a `docker()` or `podman()` sandbox removes its container. The process exiting, or receiving `SIGINT` or `SIGTERM`, removes it too, and so does the process alone being killed (`SIGKILL`, the OOM killer, a crash, a closed terminal): before it starts the container, the provider starts a small watcher process on the host (`sh`, or `node` on Windows), which removes the container once your process is gone, and exits when the sandbox closes. If the whole service or job is killed (a systemd unit stopped with `SIGKILL`, a killed CI job), the watcher goes with it and the container can be left behind: list leftovers with `docker ps -a --filter name=sandcastle-` (or `podman ps -a …`) and remove them with `rm -f`.

## Containment

What a sandbox protects you from depends on the provider. Native sandboxes are built for **accidents and prompt-injection attacks**: an agent that runs the wrong command, or follows instructions planted in an issue or a web page, can't read your credentials, write outside the repo, or touch your other processes.

They don't protect against:

- **Kernel escapes.** A native sandbox is a shared-kernel process sandbox. On Linux, `bwrap()` is about as strong as a runc container (Docker on Linux). On macOS, `seatbelt()` is weaker than Docker Desktop, which runs containers in a VM.
- **Services on your host's localhost.** The network is open, and the sandbox can reach anything listening on `127.0.0.1`, such as a dev server or a local database.
- **Process listing on macOS.** Seatbelt has no PID namespace. The agent can't signal your processes, and `ps`, `pgrep` and the process-list sysctl are blocked, but your processes aren't hidden the way they are in `bwrap()`'s own PID namespace. Paths outside the sandbox are visible as metadata: the agent can check that a path exists and read its size and timestamps, but not its contents.
- **Detached processes on macOS.** `seatbelt()` kills each `exec`'s process group. A process that leaves that group, by calling `setsid` or `setpgid`, survives `close()` and your Node process being killed. It is still under the Seatbelt profile, so it can still write the worktree and reach the network, until it exits or you kill it.

For an image-based sandbox, or a VM boundary on macOS and Windows, use `docker()` or `podman()`. For stronger isolation than a shared kernel, use a remote provider such as `vercel()`, which runs the agent in its own Firecracker microVM.

## Build-image and remove-image

An image-based provider (`docker()`, `podman()`) runs the agent in an image built from the [config directory](./glossary.md#config-directory), the `.sandcastle/` folder that `sandcastle init` creates in your repo. After you change the `Dockerfile` or `Containerfile`, rebuild the image with [build-image](./glossary.md#build-image), the CLI command that builds it, and when you no longer need it, delete it with [remove-image](./glossary.md#remove-image): see [`sandcastle docker build-image`](./cli.md#sandcastle-docker-build-image) and the commands after it. Native providers have no image.

## Custom sandbox providers

Sandcastle ships with built-in providers (see the [table above](#sandbox-providers)), but you can create your own. There are two kinds:

- **Bind-mount** — the sandbox can mount a host directory. Sandcastle creates a worktree on the host and the provider mounts it in. No file sync needed. Use this for Docker, Podman, or any local container runtime.
- **Isolated** — the sandbox has its own filesystem (e.g. a cloud VM). The provider handles syncing code in and out via `copyIn` and `copyFileOut`. Use this when the sandbox cannot access the host filesystem.

### The sandbox handle contract

Both provider types return a **sandbox handle** from their `create()` function. The handle exposes:

| Method           | Required             | Description                                                                                                                                                                                 |
| ---------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exec`           | Both                 | Run a command, optionally streaming stdout line-by-line via `options.onLine`. When `options.signal` aborts, kill the command and every process it started, then reject with `signal.reason` |
| `close`          | Both                 | Tear down the sandbox                                                                                                                                                                       |
| `copyFileIn`     | Bind-mount           | Copy a single file from the host into the sandbox                                                                                                                                           |
| `copyFileOut`    | Both                 | Copy a single file from the sandbox to the host                                                                                                                                             |
| `copyIn`         | Isolated             | Copy a file or directory from the host into the sandbox                                                                                                                                     |
| `worktreePath`   | Both                 | Absolute path to the repo directory inside the sandbox                                                                                                                                      |
| `sandboxHomedir` | Bind-mount, optional | The agent's home as commands inside the sandbox see it. Defaults to `/home/agent`                                                                                                           |
| `sandboxTmpdir`  | Bind-mount, optional | A writable temp dir as commands inside the sandbox see it. Defaults to `/tmp`                                                                                                               |
| `sandboxId`      | Both, optional       | An id outside tools can address the sandbox by, such as a container name or a vendor sandbox id. Surfaced as `Sandbox.sandboxId`                                                            |

### `ExecResult`

Every `exec` call returns an `ExecResult`:

```typescript
interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}
```

The Docker and Podman providers return `exitCode: 1` when their command process
is terminated by a signal. Numeric exit codes are preserved, including `0` for
success. Custom providers should also report signal termination as a non-zero
exit code.

### Bind-mount provider example

A minimal bind-mount provider that shells out to local processes (no container):

```typescript
import {
  createBindMountSandboxProvider,
  type BindMountCreateOptions,
  type BindMountSandboxHandle,
  type ExecResult,
} from "@ai-hero/sandcastle";
import { execFile, spawn } from "node:child_process";
import { copyFile as fsCopyFile, mkdir as fsMkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

const localProcess = () =>
  createBindMountSandboxProvider({
    name: "local-process",
    create: async (
      options: BindMountCreateOptions,
    ): Promise<BindMountSandboxHandle> => {
      const worktreePath = options.worktreePath;

      return {
        worktreePath,

        exec: (
          command: string,
          opts?: { onLine?: (line: string) => void; cwd?: string },
        ): Promise<ExecResult> => {
          if (opts?.onLine) {
            const onLine = opts.onLine;
            return new Promise((resolve, reject) => {
              const proc = spawn("sh", ["-c", command], {
                cwd: opts?.cwd ?? worktreePath,
                stdio: ["ignore", "pipe", "pipe"],
              });

              const stdoutChunks: string[] = [];
              const stderrChunks: string[] = [];

              const rl = createInterface({ input: proc.stdout! });
              rl.on("line", (line) => {
                stdoutChunks.push(line);
                onLine(line); // forward each line to Sandcastle
              });

              proc.stderr!.on("data", (chunk: Buffer) => {
                stderrChunks.push(chunk.toString());
              });

              proc.on("error", (err) => reject(err));
              proc.on("close", (code) => {
                resolve({
                  stdout: stdoutChunks.join("\n"),
                  stderr: stderrChunks.join(""),
                  exitCode: code ?? 1,
                });
              });
            });
          }

          return new Promise((resolve, reject) => {
            execFile(
              "sh",
              ["-c", command],
              { cwd: opts?.cwd ?? worktreePath, maxBuffer: 10 * 1024 * 1024 },
              (error, stdout, stderr) => {
                if (error && error.code === undefined) {
                  reject(new Error(`exec failed: ${error.message}`));
                } else {
                  resolve({
                    stdout: stdout.toString(),
                    stderr: stderr.toString(),
                    exitCode: error
                      ? typeof error.code === "number"
                        ? error.code
                        : 1
                      : 0,
                  });
                }
              },
            );
          });
        },

        copyFileIn: async (hostPath: string, sandboxPath: string) => {
          await fsMkdir(dirname(sandboxPath), { recursive: true });
          await fsCopyFile(hostPath, sandboxPath);
        },

        copyFileOut: async (sandboxPath: string, hostPath: string) => {
          await fsMkdir(dirname(hostPath), { recursive: true });
          await fsCopyFile(sandboxPath, hostPath);
        },

        close: async () => {
          // nothing to tear down for a local process
        },
      };
    },
  });
```

### Isolated provider example

A minimal isolated provider using a temp directory:

```typescript
import {
  createIsolatedSandboxProvider,
  type IsolatedSandboxHandle,
  type ExecResult,
} from "@ai-hero/sandcastle";
import { execFile, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

const tempDir = () =>
  createIsolatedSandboxProvider({
    name: "temp-dir",
    create: async (): Promise<IsolatedSandboxHandle> => {
      const root = await mkdtemp(join(tmpdir(), "sandbox-"));
      const worktreePath = join(root, "workspace");
      await mkdir(worktreePath, { recursive: true });

      return {
        worktreePath,

        exec: (
          command: string,
          opts?: { onLine?: (line: string) => void; cwd?: string },
        ): Promise<ExecResult> => {
          if (opts?.onLine) {
            const onLine = opts.onLine;
            return new Promise((resolve, reject) => {
              const proc = spawn("sh", ["-c", command], {
                cwd: opts?.cwd ?? worktreePath,
                stdio: ["ignore", "pipe", "pipe"],
              });

              const stdoutChunks: string[] = [];
              const stderrChunks: string[] = [];

              const rl = createInterface({ input: proc.stdout! });
              rl.on("line", (line) => {
                stdoutChunks.push(line);
                onLine(line);
              });

              proc.stderr!.on("data", (chunk: Buffer) => {
                stderrChunks.push(chunk.toString());
              });

              proc.on("error", (err) => reject(err));
              proc.on("close", (code) => {
                resolve({
                  stdout: stdoutChunks.join("\n"),
                  stderr: stderrChunks.join(""),
                  exitCode: code ?? 1,
                });
              });
            });
          }

          return new Promise((resolve, reject) => {
            execFile(
              "sh",
              ["-c", command],
              { cwd: opts?.cwd ?? worktreePath, maxBuffer: 10 * 1024 * 1024 },
              (error, stdout, stderr) => {
                if (error && error.code === undefined) {
                  reject(new Error(`exec failed: ${error.message}`));
                } else {
                  resolve({
                    stdout: stdout.toString(),
                    stderr: stderr.toString(),
                    exitCode: error
                      ? typeof error.code === "number"
                        ? error.code
                        : 1
                      : 0,
                  });
                }
              },
            );
          });
        },

        copyIn: async (hostPath: string, sandboxPath: string) => {
          const info = await stat(hostPath);
          if (info.isDirectory()) {
            await cp(hostPath, sandboxPath, { recursive: true });
          } else {
            await mkdir(dirname(sandboxPath), { recursive: true });
            await copyFile(hostPath, sandboxPath);
          }
        },

        copyFileOut: async (sandboxPath: string, hostPath: string) => {
          await mkdir(dirname(hostPath), { recursive: true });
          await copyFile(sandboxPath, hostPath);
        },

        close: async () => {
          await rm(root, { recursive: true, force: true });
        },
      };
    },
  });
```

### Passing to `run()`

Pass your custom provider via the `sandbox` option — it works the same as the built-in `docker()` provider:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";

const result = await run({
  agent: claudeCode("opus"),
  sandbox: localProcess(), // your custom provider
  prompt: "Fix issue #42 in this repo.",
});
```

### Reference implementations

For real-world examples, see:

- [`src/sandboxes/docker.ts`](../../src/sandboxes/docker.ts) — bind-mount provider using Docker containers (with SELinux label support)
- [`src/sandboxes/e2b.ts`](../../src/sandboxes/e2b.ts) — isolated provider using E2B sandboxes via `e2b`
- [`src/sandboxes/vercel.ts`](../../src/sandboxes/vercel.ts) — isolated provider using Vercel Firecracker microVMs via `@vercel/sandbox`
- [`src/sandboxes/modal.ts`](../../src/sandboxes/modal.ts) — isolated provider using Modal sandboxes via `modal`
- [`src/sandboxes/podman.ts`](../../src/sandboxes/podman.ts) — bind-mount provider using Podman containers (with SELinux label support)
- [`src/sandboxes/test-isolated.ts`](../../src/sandboxes/test-isolated.ts) — isolated provider using temp directories (used in tests)

## Related terms

- [Core concepts](./core-concepts.md): sandbox, host and agent
- [Branch strategies](./branch-strategies.md): how a worktree is mounted into a bind-mount sandbox, or synced with an isolated one
- [Hooks](./hooks.md): commands that run inside the sandbox as it starts, and `sudo: true` on each provider
- [Init](./init.md): choosing a provider during [init](./glossary.md#init), and the custom Dockerfile
- [CLI commands](./cli.md): [build-image](./glossary.md#build-image) and [remove-image](./glossary.md#remove-image)
- [`createSandbox()`](./run.md#createsandbox--reusable-sandbox): one sandbox for several runs
