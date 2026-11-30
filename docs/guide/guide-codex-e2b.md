# Run Codex on E2B

By the end of this page, Codex runs on E2B, through [`codex()`](./agent-provider-api.md#codex) and [`e2b()`](./sandboxes-e2b.md#e2b).

## Before you start

- [Run Sandcastle with Codex](./guide-codex.md): installing the agent's CLI, and its login.
- [Run Sandcastle on E2B](./guide-e2b.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

E2B's `"codex"` template ships the Codex CLI, as [Run Sandcastle on E2B](./guide-e2b.md#3-pick-a-template-with-your-agents-cli) shows.

## The complete example

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { e2b } from "@ai-hero/sandcastle/sandboxes/e2b";
// #endregion

await run({
  agent: codex("gpt-5.4"),
  sandbox: e2b({ template: "codex", timeoutMs: 60 * 60 * 1000 }),
  promptFile: "./.sandcastle/prompt.md",
});
```
