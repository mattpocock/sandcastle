# Hooks

Pass `hooks` to [`run()`](./run.md#run). Here a sandbox hook, a shell command Sandcastle runs inside the sandbox while it starts, installs dependencies before the agent starts:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  promptFile: ".sandcastle/prompt.md",
  hooks: {
    host: {
      onSandboxReady: [{ command: "echo sandbox is up" }],
    },
    sandbox: {
      onSandboxReady: [{ command: "npm install", timeoutMs: 300_000 }],
    },
  },
});
```

Hooks are grouped by **where** they run — `host` (on the developer's machine) or `sandbox` (inside the sandbox):

```ts
hooks: {
  host: {
    onWorktreeReady: [{ command: "cp .env.example .env" }],
    onSandboxReady:  [{ command: "echo sandbox is up" }],
  },
  sandbox: {
    onSandboxReady: [
      { command: "npm install", timeoutMs: 300_000 },
      { command: "apt-get install -y ffmpeg", sudo: true },
    ],
  },
}
```

| Hook                     | Runs on | When                                         | Working directory                           |
| ------------------------ | ------- | -------------------------------------------- | ------------------------------------------- |
| `host.onWorktreeReady`   | Host    | After `copyToWorktree`, before sandbox start | Worktree path (host repo root under `head`) |
| `host.onSandboxReady`    | Host    | After sandbox is up                          | Worktree path (host repo root under `head`) |
| `sandbox.onSandboxReady` | Sandbox | After sandbox is up                          | Sandbox repo directory                      |

**Ordering:** `copyToWorktree` -> `host.onWorktreeReady` (sequential) -> sandbox created -> `host.onSandboxReady` + `sandbox.onSandboxReady` (parallel).

- **Host hooks** run their command on your machine instead of in the sandbox. They take no `sudo` and no `cwd`: use `cd` or inline env in the command string.
- **Sandbox hooks** can set `sudo: true` to run the whole command as root. On [`docker`](./sandboxes-docker.md#docker) and [`podman`](./sandboxes-podman.md#podman) this runs it as the container's root user, so the image needs no `sudo` binary; on [`daytona`](./sandboxes-daytona.md#daytona), [`sprites`](./sandboxes-sprites.md#sprites) and [`vercel`](./sandboxes-vercel.md#vercel) it uses the sandbox's own `sudo`; on [`modal`](./sandboxes-modal.md#modal) every command already runs as root. `sudo: true` isn't available on the native providers ([`bwrap`](./sandboxes-bwrap.md#bwrap), [`seatbelt`](./sandboxes-seatbelt.md#seatbelt)), which have no root: the hook fails, naming the provider and pointing to [`docker()`](./sandboxes-docker.md#docker). Install system packages on your host instead.
- **`timeoutMs`** gives a long-running setup command, such as a dependency install, more time.
- Within each hook point, sandbox hooks run in parallel; host hooks within `onSandboxReady` also run in parallel with sandbox hooks. `host.onWorktreeReady` hooks run sequentially in declared order.

[`SandboxHooks`](./option-types.md#sandboxhooks) lists each hook's fields, its default timeout, and what happens when a hook fails.

## Related terms

- [Why Sandcastle](./why-sandcastle.md#the-host): the host and the sandbox
- [Where commits land](./where-commits-land.md): the worktree that host hooks run in
- [Native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider): why a native sandbox has no root
- [Prompts](./prompts.md#dynamic-context-with--command-): shell expressions, which run after sandbox hooks
- [`RunOptions`](./run.md#runoptions): the `hooks` option of [`run()`](./run.md#run)
