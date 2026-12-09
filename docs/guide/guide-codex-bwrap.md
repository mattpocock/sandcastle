# Run Codex with Bubblewrap on Linux

By the end of this page, Codex runs with Bubblewrap on Linux, through [`codex()`](./agent-provider-api.md#codex) and [`bwrap()`](./sandboxes-bwrap.md#bwrap).

## Before you start

- [Run Sandcastle with Codex](./guide-codex.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent codex --sandbox bwrap
```

## Where the agent's CLI comes from

The agent runs the Codex CLI on your host. Install it there, as [Run Sandcastle with Codex](./guide-codex.md#2-install-the-codex-cli) shows.

## The complete example

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: codex("gpt-5.4"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```
