# Run Codex on Fly.io Sprites

By the end of this page, Codex runs on Fly.io Sprites, through [`codex()`](./agent-provider-api.md#codex) and [`sprites()`](./sandboxes-sprites.md#sprites).

## Before you start

- [Run Sandcastle with Codex](./guide-codex.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Fly.io Sprites](./guide-sprites.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Codex CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Codex](./guide-codex.md#2-install-the-codex-cli).

## The complete example

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion

await run({
  agent: codex("gpt-5.4"),
  sandbox: sprites(),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command: "npm install -g @openai/codex",
          timeoutMs: 300_000,
        },
      ],
    },
  },
});
```
