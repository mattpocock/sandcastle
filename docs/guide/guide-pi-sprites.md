# Run Pi on Fly.io Sprites

By the end of this page, Pi runs on Fly.io Sprites, through [`pi()`](./agent-provider-api.md#pi) and [`sprites()`](./sandboxes-sprites.md#sprites).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Fly.io Sprites](./guide-sprites.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Pi CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli).

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion

await run({
  agent: pi("claude-sonnet-4-6"),
  sandbox: sprites(),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command: "npm install -g @earendil-works/pi-coding-agent",
          timeoutMs: 300_000,
        },
      ],
    },
  },
});
```
