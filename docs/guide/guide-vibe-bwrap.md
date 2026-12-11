# Run Mistral Vibe with Bubblewrap on Linux

By the end of this page, Mistral Vibe runs with Bubblewrap on Linux, through [`vibe()`](./agent-provider-api.md#vibe) and [`bwrap()`](./sandboxes-bwrap.md#bwrap).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent vibe --sandbox bwrap
```

## Where the agent's CLI comes from

The agent runs the Mistral Vibe CLI on your host. Install it there, as [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli) shows.

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```
