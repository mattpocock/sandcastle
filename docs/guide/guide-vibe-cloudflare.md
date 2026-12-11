# Run Mistral Vibe on Cloudflare Sandboxes

By the end of this page, Mistral Vibe runs on Cloudflare Sandboxes, through [`vibe()`](./agent-provider-api.md#vibe) and [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Mistral Vibe CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli).

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: cloudflare(),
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
