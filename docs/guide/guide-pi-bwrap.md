# Run Pi with Bubblewrap on Linux

By the end of this page, Pi runs with Bubblewrap on Linux, through [`pi()`](./agent-provider-api.md#pi) and [`bwrap()`](./sandboxes-bwrap.md#bwrap).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent pi --sandbox bwrap
```

## Where the agent's CLI comes from

The agent runs the Pi CLI on your host. Install it there, as [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli) shows.

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: pi("claude-sonnet-4-6"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```
