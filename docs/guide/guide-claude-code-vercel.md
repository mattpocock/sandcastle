# Run Claude Code on Vercel Sandbox

By the end of this page, Claude Code runs on Vercel Sandbox, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`vercel()`](./sandboxes-vercel.md#vercel).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Vercel Sandbox](./guide-vercel.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

Vercel's default image ships the `claude` CLI, as [Run Sandcastle on Vercel Sandbox](./guide-vercel.md#3-use-the-default-images-agent-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
// #endregion

await run({
  agent: claudeCode("claude-opus-5-5"),
  sandbox: vercel({ timeout: 45 * 60 * 1000 }),
  promptFile: "./.sandcastle/prompt.md",
});
```
