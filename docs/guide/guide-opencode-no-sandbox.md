# Run OpenCode without a sandbox

By the end of this page, OpenCode runs without a sandbox, through [`opencode()`](./agent-provider-api.md#opencode) and [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## Before you start

- [Run Sandcastle with OpenCode](./guide-opencode.md): installing the agent's CLI, and its login.
- [Run Sandcastle without a sandbox](./guide-no-sandbox.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The agent runs the OpenCode CLI on your host. Install it there, as [Run Sandcastle with OpenCode](./guide-opencode.md#2-install-the-opencode-cli) shows.

## The complete example

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```
