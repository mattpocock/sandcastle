# Reusable sandboxes and worktrees

Each [`run()`](./run.md#run) creates its own sandbox. Under merge-to-head and branch, it creates its own [worktree](./where-commits-land.md#worktree) too. A workflow of several runs pays for each of them every time. This page keeps them across runs.

## `createSandbox()`: one sandbox for several runs

Each [`run()`](./run.md#run) starts a sandbox and tears it down. A workflow that runs one agent to implement and another to review pays for two sandboxes, and installs the dependencies twice.

[`createSandbox()`](./create-sandbox.md#createsandbox) creates a reusable sandbox: one sandbox on one branch, which stays up until you close it. Each [`sandbox.run()`](./create-sandbox.md#sandbox) runs an agent in it, and each run's commits land on the same branch. [`sandbox.exec()`](./create-sandbox.md#sandbox) runs a shell command in it, such as a test between two runs:

```ts
// #region imports
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await using sandbox = await createSandbox({
  branch: "agent/fix-42",
  sandbox: docker(),
  hooks: { sandbox: { onSandboxReady: [{ command: "npm install" }] } },
});

await sandbox.run({
  agent: claudeCode("claude-opus-4-8"),
  promptFile: ".sandcastle/implement.md",
  maxIterations: 5,
});

const tests = await sandbox.exec("npm test");
if (tests.exitCode !== 0) {
  throw new Error(`Tests failed:\n${tests.stdout}`);
}

await sandbox.run({
  agent: claudeCode("claude-sonnet-4-6"),
  prompt: "Review the changes and fix any issues.",
});
```

The [hooks](./hooks.md) run once, so the second run finds the dependencies already installed. `await using` closes the sandbox when the block exits.

## `createWorktree()` — independent worktree lifecycle

Closing a reusable sandbox removes its worktree. A workflow that hands one worktree to a series of sandboxes, or keeps it after the agents finish, needs a worktree that outlives each sandbox.

[`createWorktree()`](./create-worktree.md#createworktree) creates a worktree with no sandbox, which stays on disk until you close it.

```ts
// #region imports
import { claudeCode, createWorktree } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await using wt = await createWorktree({
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
});

await wt.run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: docker(),
  prompt: "Fix issue #42.",
});

await using sandbox = await wt.createSandbox({ sandbox: docker() });
await sandbox.exec("npm test");
```

[`wt.run()`](./create-worktree.md#worktree) and [`wt.createSandbox()`](./create-worktree.md#worktree) each start a sandbox on the worktree. Closing that sandbox leaves the worktree. [`wt.close()`](./create-worktree.md#worktree) closes the worktree itself.
