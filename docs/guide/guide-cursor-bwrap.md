# Run Cursor with Bubblewrap on Linux

By the end of this page, Cursor runs with Bubblewrap on Linux, through [`cursor()`](./agent-provider-api.md#cursor) and [`bwrap()`](./sandboxes-bwrap.md#bwrap).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent cursor --sandbox bwrap
```

## Where the agent's CLI comes from

The agent runs Cursor's CLI, `agent` on your host. Install it there, as [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli) shows.

## The complete example

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```
