# Why Sandcastle

## Agents you can leave alone

You already run a coding agent by hand. You give it a piece of work, watch it, and approve the commands it wants to run. It does good work, but only while you sit there.

Walk away, and you hit a choice. Approve nothing, and the agent stops at its first command and waits for you. Approve everything, and the agent can reach whatever your user account can: your other repos, your SSH keys, your other processes.

Sandcastle is a TypeScript library that makes a coding agent safe to leave alone. It walls the agent off from the rest of your machine. Inside that wall, the agent runs every command without asking. When the agent finishes, its commits come back to your repo.

That changes what you can hand off. Leave one agent working while you do something else. Run several agents in parallel, each on its own piece of work. Chain agents into a pipeline, where one writes the code and the next reviews it.

Sandcastle works with the coding agent you already use. It walls that agent off on your own machine or in the cloud, through [many sandbox providers](./sandbox-providers.md), or one you write yourself.

The rest of this page names the three things in every run, and the one function that brings them together.

## The host

The agent needs your code, and its commits must end up back in your repo. The host is the machine where Sandcastle runs and your real git repo lives.

Every run starts on the host. The agent's commits end up in the repo there.

## The agent

You want the work done by the coding agent you already trust. The agent is that AI coding tool, such as Claude Code or Codex.

Sandcastle doesn't replace the agent. It starts the same agent you run by hand, with no one at the keyboard. The agent is swappable: you pick it in the same call that starts it.

## The sandbox

An agent that runs every command without asking needs a boundary. The sandbox is that boundary: a container, a VM or an OS process sandbox around the agent, which limits what the agent can reach.

Inside the sandbox, the agent runs freely. Your other repos, your SSH keys and your other processes stay outside it.

<details>
<summary>Does the sandbox run on the host?</summary>

Not always. A container or an OS process sandbox runs on the host. A cloud sandbox runs on another machine. Sandcastle copies your code into a cloud sandbox, and brings the commits back out. [Kinds of sandbox](./kinds-of-sandbox.md#isolated-sandbox-provider) covers each kind.

</details>

## `run()`

You don't want to create a sandbox and start the agent in it by hand for every piece of work. One function call does both. It runs on the host. It creates a sandbox and starts the agent inside it. When the agent finishes, it returns what the agent did, including its commits.

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

const result = await run({
  agent: claudeCode("claude-opus-5-5"),
  sandbox: docker(),
  prompt: "Fix the failing test in src/parser.test.ts.",
});

console.log(result.commits); // the commits the agent made
```

Here the agent is Claude Code, the sandbox is a Docker container, and the [prompt](./pieces-of-a-run.md#prompt) is a plain string. [The pieces of a run](./pieces-of-a-run.md) names each piece of the call, and the [Quick start](./quick-start.md) runs your first one.
