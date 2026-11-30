# Run Pi without a sandbox

By the end of this page, Pi runs without a sandbox, through [`pi()`](./agent-provider-api.md#pi) and [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle without a sandbox](./guide-no-sandbox.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The agent runs the Pi CLI on your host. Install it there, as [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli) shows.

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: pi("claude-sonnet-4-6"),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```
