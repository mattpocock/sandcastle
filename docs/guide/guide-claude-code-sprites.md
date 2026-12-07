# Run Claude Code on Fly.io Sprites

By the end of this page, Claude Code runs on Fly.io Sprites, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`sprites()`](./sandboxes-sprites.md#sprites).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Fly.io Sprites](./guide-sprites.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

A Sprite's base image ships the `claude` CLI, as [Run Sandcastle on Fly.io Sprites](./guide-sprites.md#3-use-the-sprites-agent-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { sprites } from "@ai-hero/sandcastle/sandboxes/sprites";
// #endregion

await run({
  agent: claudeCode("claude-opus-5-5"),
  sandbox: sprites(),
  promptFile: "./.sandcastle/prompt.md",
});
```
