# Run Cursor with Seatbelt on macOS

By the end of this page, Cursor runs with Seatbelt on macOS, through [`cursor()`](./agent-provider-api.md#cursor) and [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent cursor --sandbox seatbelt
```

## Where the agent's CLI comes from

The agent runs Cursor's CLI, `agent` on your host. Install it there, as [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli) shows.

## The complete example

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: seatbelt(),
  promptFile: "./.sandcastle/prompt.md",
});
```
