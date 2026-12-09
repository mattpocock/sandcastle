# Run Cursor on Cloudflare Sandboxes

By the end of this page, Cursor runs on Cloudflare Sandboxes, through [`cursor()`](./agent-provider-api.md#cursor) and [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs Cursor's CLI, `agent` in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli).

## The complete example

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: cloudflare(),
  promptFile: "./.sandcastle/prompt.md",
  hooks: {
    sandbox: {
      onSandboxReady: [
        {
          command: "curl https://cursor.com/install -fsS | bash",
          timeoutMs: 300_000,
        },
      ],
    },
  },
});
```
