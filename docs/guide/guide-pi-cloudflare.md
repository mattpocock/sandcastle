# Run Pi on Cloudflare Sandboxes

By the end of this page, Pi runs on Cloudflare Sandboxes, through [`pi()`](./agent-provider-api.md#pi) and [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Pi CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli).

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion

await run({
  agent: pi("anthropic/sonnet"),
  sandbox: cloudflare(),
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
