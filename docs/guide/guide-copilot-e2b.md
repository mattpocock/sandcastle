# Run GitHub Copilot CLI on E2B

By the end of this page, GitHub Copilot CLI runs on E2B, through [`copilot()`](./agent-provider-api.md#copilot) and [`e2b()`](./sandboxes-e2b.md#e2b).

## Before you start

- [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md): installing the agent's CLI, and its login.
- [Run Sandcastle on E2B](./guide-e2b.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The example installs the GitHub Copilot CLI in an `onSandboxReady` [sandbox hook](./hooks.md#sandbox-hooks), with the install command from [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md#2-install-the-github-copilot-cli).

## The complete example

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: copilot("claude-sonnet-4.5"),
  sandbox: e2b({ timeoutMs: 60 * 60 * 1000 }),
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
