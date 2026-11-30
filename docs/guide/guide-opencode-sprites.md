# Run OpenCode on Fly.io Sprites

By the end of this page, OpenCode runs on Fly.io Sprites, through [`opencode()`](./agent-provider-api.md#opencode) and [`sprites()`](./sandboxes-sprites.md#sprites).

## Before you start

- [Run Sandcastle with OpenCode](./guide-opencode.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Fly.io Sprites](./guide-sprites.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the OpenCode CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with OpenCode](./guide-opencode.md#2-install-the-opencode-cli).

## The complete example

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: sprites(),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command: "npm install -g opencode-ai@latest",
          timeoutMs: 300_000,
        },
      ],
    },
  },
});
```
