# Run GitHub Copilot CLI with Bubblewrap on Linux

By the end of this page, GitHub Copilot CLI runs with Bubblewrap on Linux, through [`copilot()`](./agent-provider-api.md#copilot) and [`bwrap()`](./sandboxes-bwrap.md#bwrap).

## Before you start

- [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent copilot --sandbox bwrap
```

## Where the agent's CLI comes from

The agent runs the GitHub Copilot CLI on your host. Install it there, as [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md#2-install-the-github-copilot-cli) shows.

## The complete example

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: copilot("claude-sonnet-4.5"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```
