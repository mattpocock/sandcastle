# Run Pi on Modal

By the end of this page, Pi runs on Modal, through [`pi()`](./agent-provider-api.md#pi) and [`modal()`](./sandboxes-modal.md#modal).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Modal](./guide-modal.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the Pi CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli).

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion

await run({
  agent: pi("claude-sonnet-4-6"),
  sandbox: modal({ timeoutMs: 2 * 60 * 60 * 1000 }),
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
