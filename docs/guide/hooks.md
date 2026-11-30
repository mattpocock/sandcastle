# Hooks

Under a [worktree](./where-commits-land.md#worktree) or an [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider), the agent's repo has no installed dependencies and no `.env`. This page covers the commands that set the repo up before the agent starts.

## Sandbox hooks

Your prompt tells the agent to run the tests. In the sandbox the tests fail, because `node_modules` isn't there. A [worktree](./where-commits-land.md#worktree) holds only what git tracks. An [isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider) copies in your commits, not your installed dependencies. You could tell the agent to install them in the prompt. Then the agent spends its time on setup. A failed install also looks like failed work.

A sandbox hook is the answer. It is a shell command Sandcastle runs inside the sandbox, once the sandbox has started and before the agent starts. Pass it to [`run()`](./run.md#run) in `hooks.sandbox.onSandboxReady`:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: vercel(),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [{ command: "npm install", timeoutMs: 300_000 }],
    },
  },
});
```

Each command runs in the repo inside the sandbox. `timeoutMs` gives a long command, such as a dependency install, more time. A run's sandbox hooks all start at once, and run in parallel. A hook that fails, or runs out of time, fails the run before the agent starts. [`SandboxHooks`](./option-types.md#sandboxhooks) lists each field and its default.

Set `sudo: true` to run the whole command as root, for an `apt-get install` for example. Each sandbox provider's Reference entry says how it runs a command as root. A [native sandbox provider](./kinds-of-sandbox.md#native-sandbox-provider) has no root.

## Host hooks

Some setup needs your host. Your `.env` doesn't exist until a secret manager writes it. Only your host is logged in to that manager. The `copyToWorktree` option of [`RunOptions`](./run.md#runoptions) copies only a file that already exists.

A host hook is the answer. It is a shell command Sandcastle runs on the host instead of in the sandbox. Host hooks go in `hooks.host`, at one of two points:

| Hook                   | When it runs                                                      |
| ---------------------- | ----------------------------------------------------------------- |
| `host.onWorktreeReady` | After the worktree exists, before the sandbox starts.             |
| `host.onSandboxReady`  | Once the sandbox has started, in parallel with the sandbox hooks. |

Here a host hook writes `.env` into the worktree, and a [bind-mount sandbox provider](./kinds-of-sandbox.md#bind-mount-sandbox-provider) then mounts the worktree:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  branchStrategy: { type: "merge-to-head" },
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    host: {
      onWorktreeReady: [{ command: "op inject -i .env.tpl -o .env" }],
    },
    sandbox: {
      onSandboxReady: [{ command: "npm install", timeoutMs: 300_000 }],
    },
  },
});
```

A host hook runs in the worktree. The head [branch strategy](./where-commits-land.md#branch-strategy) has no worktree, so there a host hook runs in your repo. The `host.onWorktreeReady` hooks run one at a time, in the order you list them. A host hook takes no `sudo`. No hook takes a `cwd`. To run one in another directory, `cd` in the command.

<details>
<summary>Does an isolated sandbox see a file a host hook writes?</summary>

No. An isolated sandbox provider copies in your commits, and the `copyToWorktree` paths. It copies those paths from your repo, not from the worktree. So a file a host hook writes into the worktree stays on the host.

`host.onWorktreeReady` runs after `copyToWorktree` has copied into the worktree. Under an isolated sandbox provider it runs before the copy instead.

</details>

[Shell expressions](./prompts.md#dynamic-context-with-command) in a prompt run after the sandbox hooks, so they see what the hooks installed. A [reusable sandbox](./branch-strategies.md) runs its hooks once for several runs.
