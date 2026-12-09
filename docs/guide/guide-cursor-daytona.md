# Run Cursor on Daytona

By the end of this page, Cursor runs on Daytona, through [`cursor()`](./agent-provider-api.md#cursor) and [`daytona()`](./sandboxes-daytona.md#daytona).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Daytona](./guide-daytona.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs Cursor's CLI, `agent` in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli).

## The complete example

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: daytona(),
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
