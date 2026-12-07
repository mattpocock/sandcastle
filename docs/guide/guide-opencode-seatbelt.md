# Run OpenCode with Seatbelt on macOS

By the end of this page, OpenCode runs with Seatbelt on macOS, through [`opencode()`](./agent-provider-api.md#opencode) and [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt).

## Before you start

- [Run Sandcastle with OpenCode](./guide-opencode.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent opencode --sandbox seatbelt
```

## Where the agent's CLI comes from

The agent runs the OpenCode CLI on your host. Install it there, as [Run Sandcastle with OpenCode](./guide-opencode.md#2-install-the-opencode-cli) shows.

## The complete example

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: seatbelt(),
  promptFile: "./.sandcastle/prompt.md",
});
```
