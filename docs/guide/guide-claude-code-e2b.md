# Run Claude Code on E2B

By the end of this page, Claude Code runs on E2B, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`e2b()`](./sandboxes-e2b.md#e2b).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle on E2B](./guide-e2b.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

E2B's `"claude"` template ships the `claude` CLI, as [Run Sandcastle on E2B](./guide-e2b.md#3-pick-a-template-with-your-agents-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: e2b({ template: "claude", timeoutMs: 60 * 60 * 1000 }),
  promptFile: "./.sandcastle/prompt.md",
});
```
