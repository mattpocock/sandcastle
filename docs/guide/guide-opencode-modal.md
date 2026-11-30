# Run OpenCode on Modal

By the end of this page, OpenCode runs on Modal, through [`opencode()`](./agent-provider-api.md#opencode) and [`modal()`](./sandboxes-modal.md#modal).

## Before you start

- [Run Sandcastle with OpenCode](./guide-opencode.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Modal](./guide-modal.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the OpenCode CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with OpenCode](./guide-opencode.md#2-install-the-opencode-cli).

## The complete example

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: modal({ timeoutMs: 2 * 60 * 60 * 1000 }),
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
