# Run Cursor on E2B

By the end of this page, Cursor runs on E2B, through [`cursor()`](./agent-provider-api.md#cursor) and [`e2b()`](./sandboxes-e2b.md#e2b).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle on E2B](./guide-e2b.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs Cursor's CLI, `agent` in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli).

## The complete example

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: e2b({ timeoutMs: 60 * 60 * 1000 }),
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
