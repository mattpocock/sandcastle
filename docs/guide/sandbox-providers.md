# Sandbox providers

The `sandbox` option on `run()` and `createSandbox()` accepts any sandbox provider, including [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox): opt in to running the agent directly on the host when isolation is undesired. Built-in providers:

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

Worktree methods (`wt.run()`, `wt.createSandbox()`) accept the same providers as their top-level counterparts.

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
  agent: claudeCode("claude-opus-4-8"),
  sandbox,
  prompt: "...",
});

// No-sandbox runs the agent directly on the host, accepted by run()
// and createSandbox(). Skips isolation entirely:
await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: noSandbox(),
  prompt: "...",
  cwd: "/path/to/other-repo", // optional: defaults to process.cwd()
});
```

You can also [create your own provider](#custom-sandbox-providers) using `createBindMountSandboxProvider` or `createIsolatedSandboxProvider`.

## Native sandboxes: `bwrap()` and `seatbelt()`

A native sandbox contains the agent with your OS's own process sandbox instead of a container: Bubblewrap on Linux and WSL2, Seatbelt on macOS. There's no image to build and no daemon to run. Each `exec` is a fresh sandboxed process that runs your host's own tools, read-only.

- **Files.** The agent can write only the repo (or its worktree), the git dirs Sandcastle mounts, a private temp dir and a private home. Your home directory, SSH keys, agent logins and other repos are hidden. The repo appears at its real host path, as it does under [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).
- **Toolchain.** Every directory on your host `PATH` is readable, plus the install root of each executable symlinked from one, so a `claude` in `~/.local/bin` or an nvm-installed `codex` just works. The install root is the executable's package when it's installed under a `node_modules` dir, and otherwise only the executable's own directory, so an `npm link`ed checkout isn't exposed. A `PATH` entry equal to your home directory or an ancestor of it, and an install root holding a `.git`, are never mounted. Add other paths with `mounts`. On macOS, [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) also makes the active developer dir readable, so `/usr/bin/git` and the other Xcode shims work: `DEVELOPER_DIR` from the sandbox's env, else the one `xcode-select` points at, else what `xcode-select -p` prints. When that's inside an Xcode.app, the app's whole `Contents` dir is readable, since Xcode's shims run its `xcodebuild`.
- **Logins.** Each sandbox gets a fresh private home, removed on close, so the agent can't use the logins stored in your home directory: `~/.claude`, `~/.codex`, `~/.config/gh`. [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) doesn't promise to keep the agent away from your macOS Keychain, so don't rely on it for that. Put the agent's login in [`.sandcastle/.env`](./pieces-of-a-run.md#agent-logins-and-env) (`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` and so on), and a `GH_TOKEN` there for `gh`. Your git identity is still copied in, so commits carry your name.
- **Env.** The agent sees only the env vars Sandcastle passes in, plus `PATH`, `HOME` and `TMPDIR`. [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) also sets `CLAUDE_CODE_TMPDIR` to the private temp dir, since Claude Code ignores `TMPDIR` and `/tmp` isn't writable, and `xcrun_db` to a file there, since the Xcode shims cache their lookups in your user temp dir instead.
- **Processes.** The agent can't signal your processes, and every process it started is killed when the sandbox closes. Under [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt), a process that leaves its process group (by calling `setsid` or `setpgid`) is the exception: see [Containment](#containment).
- **Network.** Open, including your host's localhost.
- **No root.** `exec` and hooks with `sudo: true` reject, pointing to [`docker()`](./sandboxes-docker.md#docker). There's no image to install system packages into, so install them on your host.

Both take the same small set of options, such as `mounts` for extra host paths: see [`BwrapOptions`](./sandboxes-bwrap.md#bwrapoptions) and [`SeatbeltOptions`](./sandboxes-seatbelt.md#seatbeltoptions).

A native provider never falls back to running the agent unsandboxed. When your machine can't run it, [`bwrap()`](./sandboxes-bwrap.md#bwrap) and [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) throw `NativeSandboxUnavailableError` instead, with a `fixCommand` when there's one to run.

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

**[`bwrap()`](./sandboxes-bwrap.md#bwrap) on Linux.** It needs `bwrap` on `PATH`; the error gives your distro's install command if it's missing. Ubuntu 24.04 and later block the unprivileged user namespaces Bubblewrap needs with AppArmor. The error says so, and its `fixCommand` gives `bwrap` an AppArmor profile that allows them:

```bash
printf 'abi <abi/4.0>,\ninclude <tunables/global>\nprofile bwrap %s flags=(unconfined) {\n  userns,\n}\n' "$(command -v bwrap)" \
  | sudo tee /etc/apparmor.d/bwrap >/dev/null && sudo apparmor_parser -r /etc/apparmor.d/bwrap
```

Or, more bluntly, allow user namespaces for every program: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.

**[`bwrap()`](./sandboxes-bwrap.md#bwrap) on Windows.** Run Sandcastle inside [WSL2](https://learn.microsoft.com/windows/wsl/install) and use [`bwrap()`](./sandboxes-bwrap.md#bwrap), with your repo on the Linux filesystem (ext4, for example `~/code/my-repo`), not under `/mnt/c`. Inside the sandbox, `/mnt`, `/run/WSL` and `WSL_INTEROP` are hidden, so the agent can't run a Windows `.exe`.

**[`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) on macOS.** It needs macOS 14 or later and runs the system `/usr/bin/sandbox-exec`, so there's nothing to install. macOS refuses to nest Seatbelt sandboxes, so [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) can't start inside another one; the error says so.

**Agents' own sandboxes.** The native sandbox is the containment layer, and Sandcastle already runs agents with their permission checks skipped, so turn off the agent's own sandboxing. An agent can't apply its own Seatbelt sandbox inside [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt), because macOS refuses to nest them. Inside [`bwrap()`](./sandboxes-bwrap.md#bwrap), whether an agent's own Bubblewrap sandbox can start depends on your kernel.

## E2B: `e2b()`

[`e2b()`](./sandboxes-e2b.md#e2b) runs the agent in an [E2B](https://e2b.dev) sandbox, a Firecracker microVM. Install the SDK (`npm install e2b`; it needs Node 22.19 or later) and set `E2B_API_KEY` in your shell, or pass the `apiKey` option. Keep it out of [`.sandcastle/.env`](./pieces-of-a-run.md#agent-logins-and-env).

E2B's default template has no agent CLI. Its prebuilt `claude` and `codex` templates ship one:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: e2b({ template: "claude" }),
  prompt: "...",
});
```

[`E2BOptions`](./sandboxes-e2b.md#e2boptions) lists the SDK options it takes, and the sandbox's timeout. The handle's `sandboxId` is the E2B sandbox id.

## Fly.io Sprites: `sprites()`

[`sprites()`](./sandboxes-sprites.md#sprites) runs each sandbox in a new [Fly.io Sprite](https://fly.io/sprites), a Linux microVM. It's an isolated sandbox provider: Sandcastle copies the repo in and brings the agent's commits back out. Install the SDK alongside Sandcastle:

```bash
npm install @fly/sprites
```

- **Auth.** Set a Sprites token in `SPRITES_TOKEN` in your shell. [`SpritesOptions`](./sandboxes-sprites.md#spritesoptions) lists the other ways to pass it.
- **Node 24.** `@fly/sprites` asks for Node 24 or later on the host.
- **Image.** Sprites have one base image, with `git`, Node and the `claude` CLI already installed. Install any other agent's CLI in an `onSandboxReady` hook.
- **Teardown.** A Sprite keeps running until it's deleted. [`sprites()`](./sandboxes-sprites.md#sprites) lists when Sandcastle deletes it.
- **`sandboxId`** is the Sprite's name, which the Sprites CLI and API take.

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: sprites({
    env: { MY_VAR: "value" }, // merged at launch, like docker()'s env
  }),
  prompt: "...",
});
```

## Modal: `modal()`

[`modal()`](./sandboxes-modal.md#modal) runs the agent in a [Modal](https://modal.com) sandbox. Install the SDK, an optional peer dependency, and give it a Modal token: `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`, from `modal token new` or the dashboard. [`ModalOptions`](./sandboxes-modal.md#modaloptions) lists the other ways to pass it.

```bash
npm install modal
```

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: modal(),
  prompt: "...",
});
```

- **Image.** Modal has no default image, so [`modal()`](./sandboxes-modal.md#modal) builds one with Claude Code installed. Pass `image` to use your own.
- **Root.** Modal runs every command as root, so [`modal()`](./sandboxes-modal.md#modal) sets `IS_SANDBOX=1`: Claude Code needs it before it skips its permission checks as root.
- **Lifetime.** Modal can't extend a sandbox's lifetime, so set `timeoutMs` above your longest run: see [`ModalOptions`](./sandboxes-modal.md#modaloptions).
- **`sandboxId`** is the Modal sandbox id (`sb-…`). Reattach with `modal.sandboxes.fromId(<sandboxId>)` from the `modal` SDK, then `terminate()`. Some accounts' sandboxes don't appear in `sandboxes.list()`, so keep the id.
- **Host.** The `modal` SDK needs Node 22 or later.

## Containment

What a sandbox protects you from depends on the provider. Native sandboxes are built for **accidents and prompt-injection attacks**: an agent that runs the wrong command, or follows instructions planted in an issue or a web page, can't read your credentials, write outside the repo, or touch your other processes.

They don't protect against:

- **Kernel escapes.** A native sandbox is a shared-kernel process sandbox. On Linux, [`bwrap()`](./sandboxes-bwrap.md#bwrap) is about as strong as a runc container (Docker on Linux). On macOS, [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) is weaker than Docker Desktop, which runs containers in a VM.
- **Services on your host's localhost.** The network is open, and the sandbox can reach anything listening on `127.0.0.1`, such as a dev server or a local database.
- **Process listing on macOS.** Seatbelt has no PID namespace. The agent can't signal your processes, and `ps`, `pgrep` and the process-list sysctl are blocked, but your processes aren't hidden the way they are in [`bwrap()`](./sandboxes-bwrap.md#bwrap)'s own PID namespace. Paths outside the sandbox are visible as metadata: the agent can check that a path exists and read its size and timestamps, but not its contents.
- **Detached processes on macOS.** [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) kills each `exec`'s process group. A process that leaves that group, by calling `setsid` or `setpgid`, survives `close()` and your Node process being killed. It is still under the Seatbelt profile, so it can still write the worktree and reach the network, until it exits or you kill it.

For an image-based sandbox, or a VM boundary on macOS and Windows, use [`docker()`](./sandboxes-docker.md#docker) or [`podman()`](./sandboxes-podman.md#podman). For stronger isolation than a shared kernel, use an isolated sandbox provider such as [`vercel()`](./sandboxes-vercel.md#vercel), which runs the agent in its own Firecracker microVM.

## Build-image and remove-image

An image-based provider ([`docker()`](./sandboxes-docker.md#docker), [`podman()`](./sandboxes-podman.md#podman)) runs the agent in an image built from the config directory, the `.sandcastle/` folder that `sandcastle init` creates in your repo. After you change the `Dockerfile` or `Containerfile`, rebuild the image with build-image, the CLI command that builds it, and when you no longer need it, delete it with remove-image: see [`sandcastle docker build-image`](./cli.md#sandcastle-docker-build-image) and the commands after it. Native providers have no image.

## Custom sandbox providers

Sandcastle ships with built-in providers (see the [table above](#sandbox-providers)), but you can create your own. There are two kinds:

- **Bind-mount** — the sandbox can mount a host directory. Sandcastle creates a worktree on the host and the provider mounts it in. No file sync needed. Use this for Docker, Podman, or any local container runtime.
- **Isolated** — the sandbox has its own filesystem (e.g. a cloud VM). The provider handles syncing code in and out via `copyIn` and `copyFileOut`. Use this when the sandbox cannot access the host filesystem.

### The sandbox handle contract

Both provider types return a **sandbox handle** from their `create()` function. The handle exposes:

| Method           | Required             | Description                                                                                                                      |
| ---------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `exec`           | Both                 | Run a command, optionally streaming stdout line-by-line via `options.onLine`                                                     |
| `close`          | Both                 | Tear down the sandbox                                                                                                            |
| `copyFileIn`     | Bind-mount           | Copy a single file from the host into the sandbox                                                                                |
| `copyFileOut`    | Both                 | Copy a single file from the sandbox to the host                                                                                  |
| `copyIn`         | Isolated             | Copy a file or directory from the host into the sandbox                                                                          |
| `worktreePath`   | Both                 | Absolute path to the repo directory inside the sandbox                                                                           |
| `sandboxHomedir` | Bind-mount, optional | The agent's home as commands inside the sandbox see it. Defaults to `/home/agent`                                                |
| `sandboxTmpdir`  | Bind-mount, optional | A writable temp dir as commands inside the sandbox see it. Defaults to `/tmp`                                                    |
| `sandboxId`      | Both, optional       | An id outside tools can address the sandbox by, such as a container name or a vendor sandbox id. Surfaced as `Sandbox.sandboxId` |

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

Pass your custom provider via the `sandbox` option — it works the same as the built-in [`docker()`](./sandboxes-docker.md#docker) provider:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";

const result = await run({
  agent: claudeCode("claude-opus-4-8"),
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

- [Why Sandcastle](./why-sandcastle.md#the-sandbox): sandbox, host and agent
- [Branch strategies](./branch-strategies.md): how a worktree is mounted into a bind-mount sandbox, or synced with an isolated one
- [Hooks](./hooks.md): commands that run inside the sandbox as it starts, and `sudo: true` on each provider
- [Quick start](./quick-start.md#2-run-init): choosing a provider during init
- [Init](./init.md): the custom Dockerfile
- [CLI commands](./cli.md): build-image and remove-image
- [`createSandbox()`](./create-sandbox.md#createsandbox): one sandbox for several runs
