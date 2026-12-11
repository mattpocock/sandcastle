# Run Sandcastle on Fly.io Sprites

By the end of this page, your agent runs in a [Fly.io Sprite](https://fly.io/sprites), a Linux microVM in the cloud, and its commits land in your repo. [`sprites()`](./sandboxes-sprites.md#sprites) is the sandbox provider that runs it there.

## What you need

- A repo set up by the [Quick start](./quick-start.md), with a main file and the agent's login in `.sandcastle/.env`.
- [Isolated sandbox provider](./kinds-of-sandbox.md#isolated-sandbox-provider): how your repo gets into the sandbox, and how the commits get out.
- A Sprites account, and a token from it.
- Node 24 or later on the host. The Sprites SDK asks for it.

## 1. Install the Sprites SDK

Install the SDK alongside Sandcastle:

```bash
npm install --save-dev @fly/sprites
```

## 2. Set your token

Set [`SPRITES_TOKEN`](./environment-variables.md#sprites-token) in your shell:

```bash
export SPRITES_TOKEN=<token>
```

Keep it out of `.sandcastle/.env`. [Environment variables](./environment-variables.md) says why. To pass the token in code instead, set the `token` option of [`SpritesOptions`](./sandboxes-sprites.md#spritesoptions).

## 3. Use the Sprite's agent CLI

Sprites have one base image. It ships `git`, Node and the `claude` CLI. [`claudeCode()`](./agent-provider-api.md#claudecode) needs no setup. In your main file, pass [`sprites()`](./sandboxes-sprites.md#sprites) as the `sandbox` option:

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: sprites(),
  promptFile: "./.sandcastle/prompt.md",
});
```

For any other agent, install its CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks).

## 4. Run the main file

```bash
npx tsx .sandcastle/main.mts
```

A Sprite keeps running until it is deleted. [`sprites()`](./sandboxes-sprites.md#sprites) lists when Sandcastle deletes it, an interrupted run included.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: sprites(),
  promptFile: "./.sandcastle/prompt.md",
});
```

## With each agent

Each page below holds the complete example for one agent on Fly.io Sprites:

- [Claude Code](./guide-claude-code-sprites.md)
- [Codex](./guide-codex-sprites.md)
- [GitHub Copilot CLI](./guide-copilot-sprites.md)
- [Cursor](./guide-cursor-sprites.md)
- [OpenCode](./guide-opencode-sprites.md)
- [Pi](./guide-pi-sprites.md)
- [Mistral Vibe](./guide-vibe-sprites.md)
