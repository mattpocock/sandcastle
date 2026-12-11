# Run Mistral Vibe on E2B

By the end of this page, Mistral Vibe runs on E2B, through [`vibe()`](./agent-provider-api.md#vibe) and [`e2b()`](./sandboxes-e2b.md#e2b).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle on E2B](./guide-e2b.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Mistral Vibe CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli).

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: e2b({ timeoutMs: 60 * 60 * 1000 }),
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
