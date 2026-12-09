# Run Cursor without a sandbox

By the end of this page, Cursor runs without a sandbox, through [`cursor()`](./agent-provider-api.md#cursor) and [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle without a sandbox](./guide-no-sandbox.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The agent runs Cursor's CLI, `agent` on your host. Install it there, as [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli) shows.

## The complete example

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```
