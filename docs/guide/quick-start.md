# Quick start

> Pre-release: the API may still change.

Sandcastle is a TypeScript library for running AI coding agents in sandboxes:

1. You create a sandbox with `createSandbox()`, from any provider. It starts empty, with only the env you give it.
2. You set it up with `sandbox.exec()`: clone your repo, install its dependencies.
3. You run an agent in it with `sandbox.session()`, and get its final message, or typed output, back. A session can also detach, carry on after your process exits, and report back when it's done.

## Install

```bash
npm install @ai-hero/sandcastle
npx sandcastle init
```

`sandcastle init` asks for an agent and a sandbox provider, and scaffolds `.sandcastle/` with a main file that creates one sandbox and runs one session.

## Your first session

```ts
import { claudeCode, createSandbox } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";

await using sandbox = await createSandbox({
  provider: bwrap(),
  env: { GH_TOKEN: token, CLAUDE_CODE_OAUTH_TOKEN: claudeToken },
  timeLimitMinutes: 60,
});
await sandbox.exec(
  'git clone "https://x-access-token:$GH_TOKEN@github.com/you/repo.git" .',
);

const result = await sandbox.session({
  agent: claudeCode("opus"),
  prompt: "Fix the failing test, then commit.",
});
console.log(result.finalMessage);
```

The sandbox ends when `sandbox` goes out of scope, or at its time limit. Nothing comes back to your machine by itself: the agent pushes its work, as it would from any clone.

## Sandbox providers

Every provider gives you the same handle. Pick one for where the agent should run:

- On your own machine, with your OS's process sandbox: [Bubblewrap](./sandboxes-bwrap.md) on Linux and WSL2, [Seatbelt](./sandboxes-seatbelt.md) on macOS.
- On your own machine, in a container: [Docker](./sandboxes-docker.md) and [Podman](./sandboxes-podman.md).
- In the cloud: [E2B](./sandboxes-e2b.md), [Fly.io Sprites](./sandboxes-sprites.md), [Modal](./sandboxes-modal.md) and [Vercel](./sandboxes-vercel.md).
- On a throwaway CI runner, with no sandbox: [Host](./sandboxes-host.md).

## Agents

Sandcastle runs Claude Code, Codex, Cursor, OpenCode, Copilot and Pi. Claude Code, Codex and OpenCode also take a typed `config`: see [Typed agent configuration](./agent-config.md).

## Tasks

The [bundled tasks](./bundled-tasks.md) (`@ai-hero/sandcastle/tasks`) are ready-made jobs: `implement` turns a ticket into a PR, `review` reviews a PR, and `general` runs a prompt.
