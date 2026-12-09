# Run GitHub Copilot CLI on Cloudflare Sandboxes

By the end of this page, GitHub Copilot CLI runs on Cloudflare Sandboxes, through [`copilot()`](./agent-provider-api.md#copilot) and [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare).

## Before you start

- [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the GitHub Copilot CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md#2-install-the-github-copilot-cli).

## The complete example

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion

await run({
  agent: copilot("claude-sonnet-5.5"),
  sandbox: cloudflare(),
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
