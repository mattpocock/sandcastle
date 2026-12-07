# Run Claude Code on Daytona

By the end of this page, Claude Code runs on Daytona, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`daytona()`](./sandboxes-daytona.md#daytona).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Daytona](./guide-daytona.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

Daytona's default snapshot ships the `claude` CLI, as [Run Sandcastle on Daytona](./guide-daytona.md#3-use-the-default-snapshots-agent-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { daytona } from "@ai-hero/sandcastle/sandboxes/daytona";
// #endregion

await run({
  agent: claudeCode("claude-opus-5-5"),
  sandbox: daytona(),
  promptFile: "./.sandcastle/prompt.md",
});
```
