# Run GitHub Copilot CLI without a sandbox

By the end of this page, GitHub Copilot CLI runs without a sandbox, through [`copilot()`](./agent-provider-api.md#copilot) and [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## Before you start

- [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md): installing the agent's CLI, and its login.
- [Run Sandcastle without a sandbox](./guide-no-sandbox.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The agent runs the GitHub Copilot CLI on your host. Install it there, as [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md#2-install-the-github-copilot-cli) shows.

## The complete example

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: copilot("claude-sonnet-5.5"),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```
