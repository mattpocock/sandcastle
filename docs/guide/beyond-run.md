# Beyond `run()`

Each [`run()`](./run.md#run) starts its own sandbox, and tears it down when the run ends. This page covers how to keep a sandbox across several runs.

## Reusable sandbox

A workflow runs one agent to implement a change, then another to review it. With [`run()`](./run.md#run), that is two runs, so two sandboxes. Each sandbox starts from scratch, and its [sandbox hooks](./hooks.md#sandbox-hooks) install the dependencies again.

A reusable sandbox is the answer. It is one sandbox on one branch. It stays up until you close it. [`createSandbox()`](./create-sandbox.md#createsandbox) creates one. Each [`sandbox.run()`](./create-sandbox.md#sandbox) runs an agent in it. Every run's commits land on that branch. [`sandbox.exec()`](./create-sandbox.md#sandbox) runs a shell command in it, such as your tests between two runs:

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
  agent: claudeCode("opus"),
  promptFile: ".sandcastle/implement.md",
  maxIterations: 5,
});

const tests = await sandbox.exec("npm test");
if (tests.exitCode !== 0) {
  throw new Error(`Tests failed:\n${tests.stdout}`);
}

await sandbox.run({
  agent: claudeCode("sonnet"),
  prompt: "Review the changes and fix any issues.",
});
```

The sandbox hooks run once, when the sandbox starts. The second run finds the dependencies already installed. `await using` closes the sandbox when its block exits.

<details>
<summary>How do I run a reusable sandbox on my own checkout?</summary>

Pass the head [branch strategy](./where-commits-land.md#branch-strategy) instead of `branch`. This suits a checkout that is already set aside for the agent, such as a git worktree you created. Git won't check its branch out a second time, so a sandbox on `branch` can't use it:

```ts
// #region imports
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await using sandbox = await createSandbox({
  branchStrategy: { type: "head" },
  cwd: "../my-app-fix-42",
  sandbox: docker(),
});

await sandbox.run({ agent: claudeCode("opus"), prompt: "Fix issue #42." });
await sandbox.exec("npm test");
```

The agent commits to the branch that checkout is on. Closing the sandbox leaves the checkout as it is. [`CreateHeadSandboxOptions`](./create-sandbox.md#createheadsandboxoptions) lists the options head takes.

</details>

<details>
<summary>How do I keep a worktree after its sandbox closes?</summary>

Create the [worktree](./where-commits-land.md#worktree) yourself. Closing a reusable sandbox removes its worktree, unless the worktree has uncommitted changes ([`Sandbox`](./create-sandbox.md#sandbox)). A workflow that hands one worktree to several sandboxes in turn, or keeps it after the agents finish, needs a worktree that outlives each sandbox.

[`createWorktree()`](./create-worktree.md#createworktree) creates a worktree with no sandbox. It stays on disk until you close it:

```ts
// #region imports
import { claudeCode, createWorktree } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await using wt = await createWorktree({
  branchStrategy: { type: "branch", branch: "agent/fix-42" },
});

await wt.run({
  agent: claudeCode("opus"),
  sandbox: docker(),
  prompt: "Fix issue #42.",
});

await using sandbox = await wt.createSandbox({ sandbox: docker() });
await sandbox.exec("npm test");
```

A sandbox from [`wt.createSandbox()`](./create-worktree.md#worktree) leaves the worktree when it closes. [`Worktree`](./create-worktree.md#worktree) lists what each member does.

</details>

A reusable sandbox lets one script chain agents and checks: implement, test, then review. This is the last section of Learn. The Guides set Sandcastle up with each provider, starting with [Run Sandcastle with Docker](./guide-docker.md). The Reference opens with [`run()`](./run.md#run).
