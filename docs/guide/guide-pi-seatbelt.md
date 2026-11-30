# Run Pi with Seatbelt on macOS

By the end of this page, Pi runs with Seatbelt on macOS, through [`pi()`](./agent-provider-api.md#pi) and [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent pi --sandbox seatbelt
```

## Where the agent's CLI comes from

The agent runs the Pi CLI on your host. Install it there, as [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli) shows.

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: pi("claude-sonnet-4-6"),
  sandbox: seatbelt(),
  promptFile: "./.sandcastle/prompt.md",
});
```
