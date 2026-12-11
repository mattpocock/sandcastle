# Run Mistral Vibe on Daytona

By the end of this page, Mistral Vibe runs on Daytona, through [`vibe()`](./agent-provider-api.md#vibe) and [`daytona()`](./sandboxes-daytona.md#daytona).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Daytona](./guide-daytona.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Mistral Vibe CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli).

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: daytona(),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command: "uv tool install mistral-vibe",
          timeoutMs: 300_000,
        },
      ],
    },
  },
});
```
