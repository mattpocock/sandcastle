# Run Claude Code with Bubblewrap on Linux

By the end of this page, Claude Code runs with Bubblewrap on Linux, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`bwrap()`](./sandboxes-bwrap.md#bwrap).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Bubblewrap on Linux](./guide-bwrap.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent claude-code --sandbox bwrap
```

## Where the agent's CLI comes from

The agent runs the `claude` CLI on your host. Install it there, as [Run Sandcastle with Claude Code](./guide-claude-code.md#2-install-the-claude-code-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: bwrap(),
  promptFile: "./.sandcastle/prompt.md",
});
```
