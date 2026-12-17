# Kinds of sandbox

[The pieces of a run](./pieces-of-a-run.md#sandbox-provider) swaps [`bwrap()`](./sandboxes-bwrap.md#bwrap) for [`docker()`](./sandboxes-docker.md#docker), and nothing else in the call changes. The two still differ. They keep the agent away from your machine in different ways. They also let it reach different things.

Sandcastle sorts its sandbox providers into kinds. This page covers each kind, and what it lets the agent reach.

Each example below passes the sandbox provider to [`run()`](./run.md#run). [`createSandbox()`](./create-sandbox.md#createsandbox) takes the same provider, as `sandbox`, to make a [reusable sandbox](./beyond-run.md#reusable-sandbox). Some [init templates](./loops-tasks-and-timeouts.md#init-templates) start that way.

## Bind-mount sandbox provider

The agent must edit your code, and its commits must reach your repo. Copying the repo into a sandbox and back again costs time on every run.

A bind-mount sandbox provider mounts your repo from the host into the sandbox. The agent edits the files in place. Its commits are already on the host when it exits, so there is nothing to copy back.

[`docker()`](./sandboxes-docker.md#docker) and [`podman()`](./sandboxes-podman.md#podman) are bind-mount sandbox providers. Each runs the agent in a container on the host:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: podman(),
  promptFile: "./.sandcastle/prompt.md",
});
```

A container needs your tools inside it. The next heading covers how they get there.

## Image

A container starts with nothing you need inside it. The agent's CLI, git and your project's tools must all be in place before the agent starts.

The image is that starting point. [`docker()`](./sandboxes-docker.md#docker) and [`podman()`](./sandboxes-podman.md#podman) start each sandbox from an image. The image is built from a file in the [config directory](./pieces-of-a-run.md#config-directory): [`.sandcastle/Dockerfile`](./config-directory.md#sandcastledockerfile) or [`.sandcastle/Containerfile`](./config-directory.md#sandcastlecontainerfile). [`sandcastle init`](./cli.md#sandcastle-init) writes that file, and can build the image for you.

The `imageName` option picks the image. It defaults to `sandcastle:<repo-dir-name>`, the name [`defaultImageName()`](./sandboxes-docker.md#defaultimagename) returns:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: docker({ imageName: "sandcastle:my-app" }),
  promptFile: "./.sandcastle/prompt.md",
});
```

### Build-image and remove-image

You add a tool to the Dockerfile, but the image doesn't change by itself. The next run starts from the old image.

Build-image is the CLI command that rebuilds the image from the config directory. Remove-image deletes the image once you no longer need it:

```bash
npx sandcastle docker build-image
npx sandcastle docker remove-image
```

Podman has the same two commands, under `sandcastle podman`. The [CLI](./cli.md#sandcastle-docker-build-image) reference lists their flags.

## Native sandbox provider

An image takes time to build, and a container needs a daemon to run. Every tool the agent needs, such as Node, git and its own CLI, must be installed into the image first.

A native sandbox provider is a bind-mount sandbox provider that uses your OS's own process sandbox instead of a container. The agent runs your host's own tools, read-only. A native sandbox provider has no image to build and no daemon to run.

Sandcastle ships one native sandbox provider per OS:

- [`bwrap()`](./sandboxes-bwrap.md#bwrap) uses Bubblewrap, on Linux and WSL2.
- [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) uses Seatbelt, on macOS.

This main file picks one by platform. It works on both:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: process.platform === "darwin" ? seatbelt() : bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```

Inside a native sandbox, the agent reaches this much of your machine:

- **Files.** The agent can write only the repo, the git directories Sandcastle mounts, a private temp directory and a private home. Your home directory, your SSH keys, your agent logins and your other repos are hidden. The repo appears at its real host path.
- **Tools.** Every directory on your `PATH` is readable, so the agent runs the tools you run.
- **Logins.** The private home is new for each sandbox, and is removed when the sandbox closes. The agent can't use the logins stored in your home directory, such as `~/.claude`, `~/.codex` or `~/.config/gh`. Put the agent's login in [`.sandcastle/.env`](./pieces-of-a-run.md#agent-logins-and-env) instead. Your git identity is still copied in, so commits carry your name.
- **Env.** The agent sees only the environment variables Sandcastle passes in, plus `PATH`, `HOME` and `TMPDIR`.
- **Processes.** The agent can't signal your processes. Closing the sandbox kills the processes the agent started, with one exception under Seatbelt: see [Containment](#containment).
- **Network.** The network is open, including your host's localhost. Under Seatbelt, the [`network`](./sandboxes-seatbelt.md#seatbeltoptions) option can close it.
- **Root.** Nothing in the sandbox runs as root, so a [sandbox hook](./hooks.md#sandbox-hooks) with `sudo: true` rejects.

Each native sandbox provider takes `mounts`, for host paths beyond these. [`BwrapOptions`](./sandboxes-bwrap.md#bwrapoptions) and [`SeatbeltOptions`](./sandboxes-seatbelt.md#seatbeltoptions) list the options. [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md) and [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md) set each provider up on its OS.

<details>
<summary>Which tools on my PATH can the agent run?</summary>

Every directory on your `PATH` is readable. So is the install root of each executable symlinked from one. A `claude` in `~/.local/bin`, or a Codex CLI installed with nvm, can then run.

The install root is the executable's package when it sits under a `node_modules` directory. Otherwise it is only the executable's own directory, so an `npm link`ed checkout stays hidden.

Two kinds of path are never mounted:

- a `PATH` entry that is your home directory, or a directory above it;
- an install root that holds a `.git`.

Add any other path with `mounts`.

</details>

<details>
<summary>What happens when my machine can't run the native sandbox?</summary>

A native sandbox provider never falls back to running the agent unsandboxed. When your machine can't run it, [`bwrap()`](./sandboxes-bwrap.md#bwrap) or [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) throws [`NativeSandboxUnavailableError`](./errors.md#nativesandboxunavailableerror):

```typescript
// #region imports
import { NativeSandboxUnavailableError } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

try {
  bwrap();
} catch (error) {
  if (error instanceof NativeSandboxUnavailableError) {
    console.error(error.message); // why, in plain words
    console.error(error.fixCommand); // the command that fixes it, or undefined
  }
}
```

</details>

<details>
<summary>Should the agent use its own sandbox too?</summary>

No. Turn off the agent's own sandboxing. The native sandbox is already the boundary.

macOS refuses to nest Seatbelt sandboxes. An agent's own Seatbelt sandbox can't start inside [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt).

</details>

## Isolated sandbox provider

You want the agent off your machine, on a machine in the cloud. A machine in the cloud can't mount a directory from your laptop.

An isolated sandbox provider gives the sandbox its own filesystem. Sandcastle copies your repo in when the sandbox starts. When the agent finishes, Sandcastle copies its commits back out to the host.

[`e2b()`](./sandboxes-e2b.md#e2b), [`modal()`](./sandboxes-modal.md#modal), [`sprites()`](./sandboxes-sprites.md#sprites), [`vercel()`](./sandboxes-vercel.md#vercel), [`daytona()`](./sandboxes-daytona.md#daytona) and [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare) are isolated sandbox providers. Each runs the agent on a cloud service:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: vercel(),
  promptFile: "./.sandcastle/prompt.md",
});
```

Each service needs its own setup on the host: an SDK, or a Worker you deploy for Cloudflare. Each also needs its own login, read on the host. Each provider's Reference entry lists what it reads. Each service brings its own image or template, too. Each of [E2B](./guide-e2b.md), [Modal](./guide-modal.md), [Sprites](./guide-sprites.md), [Vercel](./guide-vercel.md), [Daytona](./guide-daytona.md) and [Cloudflare](./guide-cloudflare.md) has its own Guide.

## No-sandbox provider

Sometimes the host is already a boundary, such as a CI runner you throw away after the job. A second boundary around the agent only adds setup.

A no-sandbox provider creates no sandbox. The agent runs directly on the host. [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox) is the one Sandcastle ships:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```

A no-sandbox provider hides nothing. The agent can read and write anything your user can. It also sees your whole shell environment, as [Agent logins and env](./pieces-of-a-run.md#agent-logins-and-env) notes.

## Containment

Each kind of sandbox stops some things and lets others through. Pick the kind by what you need it to stop.

A native sandbox guards against accidents and prompt-injection attacks. An agent that runs the wrong command, or follows instructions planted in an issue or a web page, can't read your logins, write outside the repo, or touch your other processes. For a boundary that doesn't share your kernel, use a sandbox in a VM: [`docker()`](./sandboxes-docker.md#docker) or [`podman()`](./sandboxes-podman.md#podman) on macOS and Windows, or an isolated sandbox provider.

No kind of sandbox closes the network by default. An agent that follows planted instructions can send out anything it can read: your repo, and every env var and secret you [pass in](./pieces-of-a-run.md#agent-logins-and-env). Sandcastle doesn't filter that traffic. The sandbox provider controls it. The `network` option of [`DockerOptions`](./sandboxes-docker.md#dockeroptions) or [`PodmanOptions`](./sandboxes-podman.md#podmanoptions) picks the container's network, such as an internal one. Under [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt), [`network: "none"`](./sandboxes-seatbelt.md#seatbeltoptions) closes it. [`bwrap()`](./sandboxes-bwrap.md#bwrap) has no such option. An isolated sandbox provider uses its cloud service's own egress settings, through the options its Reference entry lists.

Pass in only the secrets the agent needs, and keep a human reviewing its PRs.

<details>
<summary>What doesn't a native sandbox protect against?</summary>

- **Kernel escapes.** A native sandbox shares your kernel. On Linux, [`bwrap()`](./sandboxes-bwrap.md#bwrap) is as strong as a runc container. Docker on Linux runs runc containers. On macOS, [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) is weaker than Docker Desktop, which runs containers in a VM.
- **Services on your host's localhost.** The network is open. The agent can reach anything listening on `127.0.0.1`, such as a dev server or a local database. [`seatbelt({ network: "none" })`](./sandboxes-seatbelt.md#seatbeltoptions) closes it, along with every other IP connection.
- **Process listing on macOS.** Seatbelt has no PID namespace. Your processes aren't hidden the way they are in [`bwrap()`](./sandboxes-bwrap.md#bwrap)'s own PID namespace. Seatbelt blocks `ps`, `pgrep` and the process-list sysctl instead.
- **File metadata on macOS.** Under [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt), the agent can check that a path outside the sandbox exists, and read its size and timestamps. It can't read the file's contents.
- **Keychain on macOS.** Don't rely on [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) to keep the agent away from your macOS Keychain.
- **Detached processes on macOS.** [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt) kills each command's process group. A process that leaves that group, by calling `setsid` or `setpgid`, survives the sandbox closing and your Node process being killed. It is still under the Seatbelt profile. Until it exits, it can still write the repo and reach the network.

For a boundary stronger than a shared kernel, use an isolated sandbox provider such as [`vercel()`](./sandboxes-vercel.md#vercel). It runs the agent in its own Firecracker microVM.

</details>

## Custom sandbox providers

Your sandbox may be one Sandcastle doesn't ship, such as another container runtime or a VM your team runs.

A custom sandbox provider is the answer. Write a bind-mount sandbox provider with [`createBindMountSandboxProvider()`](./sandbox-provider-api.md#createbindmountsandboxprovider), or an isolated one with [`createIsolatedSandboxProvider()`](./sandbox-provider-api.md#createisolatedsandboxprovider). Its `create()` function returns a sandbox handle, the object Sandcastle drives the sandbox through. [`BindMountSandboxHandle`](./sandbox-provider-api.md#bindmountsandboxhandle) and [`IsolatedSandboxHandle`](./sandbox-provider-api.md#isolatedsandboxhandle) list what each handle must do. Pass the provider as `sandbox`, like any other.

<details>
<summary>What does a working custom sandbox provider look like?</summary>

This bind-mount sandbox provider runs each command as a local process, with no container. Its `exec` streams each line of output to Sandcastle through `onLine`:

```typescript
// #region imports
import {
  run,
  claudeCode,
  createBindMountSandboxProvider,
  type BindMountSandboxHandle,
  type ExecResult,
} from "@ai-hero/sandcastle";
import { execFile, spawn } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
// #endregion

const localProcess = () =>
  createBindMountSandboxProvider({
    name: "local-process",
    create: async ({ worktreePath }): Promise<BindMountSandboxHandle> => ({
      worktreePath,
      exec: (command, opts) =>
        runCommand(command, opts?.cwd ?? worktreePath, opts?.onLine),
      copyFileIn: async (hostPath, sandboxPath) => {
        await mkdir(dirname(sandboxPath), { recursive: true });
        await copyFile(hostPath, sandboxPath);
      },
      copyFileOut: async (sandboxPath, hostPath) => {
        await mkdir(dirname(hostPath), { recursive: true });
        await copyFile(sandboxPath, hostPath);
      },
      close: async () => {}, // nothing to tear down for a local process
    }),
  });

await run({
  agent: claudeCode("opus"),
  sandbox: localProcess(),
  promptFile: "./.sandcastle/prompt.md",
});

// #region runCommand
function runCommand(
  command: string,
  cwd: string,
  onLine?: (line: string) => void,
): Promise<ExecResult> {
  if (onLine) {
    return new Promise((resolve, reject) => {
      const proc = spawn("sh", ["-c", command], {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const stdout: string[] = [];
      const stderr: string[] = [];
      createInterface({ input: proc.stdout }).on("line", (line) => {
        stdout.push(line);
        onLine(line);
      });
      proc.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString()));
      proc.on("error", reject);
      proc.on("close", (code) =>
        resolve({
          stdout: stdout.join("\n"),
          stderr: stderr.join(""),
          exitCode: code ?? 1,
        }),
      );
    });
  }
  return new Promise((resolve, reject) => {
    execFile(
      "sh",
      ["-c", command],
      { cwd, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && error.code === undefined) {
          reject(new Error(`exec failed: ${error.message}`));
          return;
        }
        resolve({
          stdout,
          stderr,
          exitCode: error
            ? typeof error.code === "number"
              ? error.code
              : 1
            : 0,
        });
      },
    );
  });
}
// #endregion
```

An isolated sandbox provider differs in two places. Its `create()` makes the sandbox's own `worktreePath`. Its handle copies code in with `copyIn`, which takes a file or a whole directory, in place of `copyFileIn`. This one uses a temp directory as the sandbox:

```typescript
// #region imports
import {
  createIsolatedSandboxProvider,
  type ExecResult,
  type IsolatedSandboxHandle,
} from "@ai-hero/sandcastle";
import { execFile, spawn } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
// #endregion

const tempDir = () =>
  createIsolatedSandboxProvider({
    name: "temp-dir",
    create: async (): Promise<IsolatedSandboxHandle> => {
      const root = await mkdtemp(join(tmpdir(), "sandbox-"));
      const worktreePath = join(root, "workspace");
      await mkdir(worktreePath, { recursive: true });

      return {
        worktreePath,
        exec: (command, opts) =>
          runCommand(command, opts?.cwd ?? worktreePath, opts?.onLine),
        copyIn: async (hostPath, sandboxPath) => {
          if ((await stat(hostPath)).isDirectory()) {
            await cp(hostPath, sandboxPath, { recursive: true });
          } else {
            await mkdir(dirname(sandboxPath), { recursive: true });
            await copyFile(hostPath, sandboxPath);
          }
        },
        copyFileOut: async (sandboxPath, hostPath) => {
          await mkdir(dirname(hostPath), { recursive: true });
          await copyFile(sandboxPath, hostPath);
        },
        close: async () => {
          await rm(root, { recursive: true, force: true });
        },
      };
    },
  });

// #region runCommand
function runCommand(
  command: string,
  cwd: string,
  onLine?: (line: string) => void,
): Promise<ExecResult> {
  if (onLine) {
    return new Promise((resolve, reject) => {
      const proc = spawn("sh", ["-c", command], {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const stdout: string[] = [];
      const stderr: string[] = [];
      createInterface({ input: proc.stdout }).on("line", (line) => {
        stdout.push(line);
        onLine(line);
      });
      proc.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString()));
      proc.on("error", reject);
      proc.on("close", (code) =>
        resolve({
          stdout: stdout.join("\n"),
          stderr: stderr.join(""),
          exitCode: code ?? 1,
        }),
      );
    });
  }
  return new Promise((resolve, reject) => {
    execFile(
      "sh",
      ["-c", command],
      { cwd, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && error.code === undefined) {
          reject(new Error(`exec failed: ${error.message}`));
          return;
        }
        resolve({
          stdout,
          stderr,
          exitCode: error
            ? typeof error.code === "number"
              ? error.code
              : 1
            : 0,
        });
      },
    );
  });
}
// #endregion
```

The providers Sandcastle ships are built on the same API:

- [`docker()`](./sandboxes-docker.md#docker) and [`podman()`](./sandboxes-podman.md#podman): bind-mount sandbox providers on containers.
- [`e2b()`](./sandboxes-e2b.md#e2b), [`modal()`](./sandboxes-modal.md#modal) and [`vercel()`](./sandboxes-vercel.md#vercel): isolated sandbox providers on cloud services.

</details>

Each kind also decides where the agent's commits land by default. [Where commits land](./where-commits-land.md) builds on these kinds.
