# Run Claude Code on Cloudflare Sandboxes

By the end of this page, Claude Code runs on Cloudflare Sandboxes, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`cloudflare()`](./sandboxes-cloudflare.md#cloudflare).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The bridge's image ships the `claude` CLI, as [Run Sandcastle on Cloudflare Sandboxes](./guide-cloudflare.md#5-use-the-bridge-images-agent-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { cloudflare } from "@ai-hero/sandcastle/sandboxes/cloudflare";
// #endregion

await run({
  agent: claudeCode("opus"),
  sandbox: cloudflare(),
  promptFile: "./.sandcastle/prompt.md",
});
```
