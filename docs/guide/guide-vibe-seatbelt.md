# Run Mistral Vibe with Seatbelt on macOS

By the end of this page, Mistral Vibe runs with Seatbelt on macOS, through [`vibe()`](./agent-provider-api.md#vibe) and [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent vibe --sandbox seatbelt
```

## Where the agent's CLI comes from

The agent runs the Mistral Vibe CLI on your host. Install it there, as [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli) shows.

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: seatbelt(),
  promptFile: "./.sandcastle/prompt.md",
});
```
