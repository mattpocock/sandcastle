# Run GitHub Copilot CLI on Fly.io Sprites

By the end of this page, GitHub Copilot CLI runs on Fly.io Sprites, through [`copilot()`](./agent-provider-api.md#copilot) and [`sprites()`](./sandboxes-sprites.md#sprites).

## Before you start

- [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Fly.io Sprites](./guide-sprites.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the GitHub Copilot CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md#2-install-the-github-copilot-cli).

## The complete example

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion

await run({
  agent: copilot("claude-sonnet-4.5"),
  sandbox: sprites(),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command: "npm install -g @github/copilot",
          timeoutMs: 300_000,
        },
      ],
    },
  },
});
```
