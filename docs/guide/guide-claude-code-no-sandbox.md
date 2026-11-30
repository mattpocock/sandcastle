# Run Claude Code without a sandbox

By the end of this page, Claude Code runs without a sandbox, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle without a sandbox](./guide-no-sandbox.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The agent runs the `claude` CLI on your host. Install it there, as [Run Sandcastle with Claude Code](./guide-claude-code.md#2-install-the-claude-code-cli) shows.

The example sets `permissionMode`, as [Run Sandcastle with Claude Code](./guide-claude-code.md#4-set-the-options-you-need) advises when nothing else guards your host.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8", { permissionMode: "auto" }),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```
