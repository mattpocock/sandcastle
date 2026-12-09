# Run OpenCode with Bubblewrap on Linux

By the end of this page, OpenCode runs with Bubblewrap on Linux, through [`opencode()`](./agent-provider-api.md#opencode) and [`bwrap()`](./sandboxes-bwrap.md#bwrap).

## Before you start

- [Run Sandcastle with OpenCode](./guide-opencode.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent opencode --sandbox bwrap
```

## Where the agent's CLI comes from

The agent runs the OpenCode CLI on your host. Install it there, as [Run Sandcastle with OpenCode](./guide-opencode.md#2-install-the-opencode-cli) shows.

## The complete example

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```
