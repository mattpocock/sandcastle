# Run Claude Code on Modal

By the end of this page, Claude Code runs on Modal, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`modal()`](./sandboxes-modal.md#modal).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Modal](./guide-modal.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The image [`modal()`](./sandboxes-modal.md#modal) builds when you pass no `image` ships the `claude` CLI, as [Run Sandcastle on Modal](./guide-modal.md#3-pick-an-image-with-your-agents-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { modal } from "@ai-hero/sandcastle/sandboxes/modal";
// #endregion

await run({
  agent: claudeCode("claude-opus-5-5"),
  sandbox: modal({ timeoutMs: 2 * 60 * 60 * 1000 }),
  promptFile: "./.sandcastle/prompt.md",
});
```
