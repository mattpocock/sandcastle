# Run Codex without a sandbox

By the end of this page, Codex runs without a sandbox, through [`codex()`](./agent-provider-api.md#codex) and [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## Before you start

- [Run Sandcastle with Codex](./guide-codex.md): installing the agent's CLI, and its login.
- [Run Sandcastle without a sandbox](./guide-no-sandbox.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The agent runs the Codex CLI on your host. Install it there, as [Run Sandcastle with Codex](./guide-codex.md#2-install-the-codex-cli) shows.

The example sets `approvalsReviewer`, as [Run Sandcastle with Codex](./guide-codex.md#4-set-the-options-you-need) advises when nothing else guards your host.

## The complete example

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: codex("gpt-5.4", { approvalsReviewer: "auto_review" }),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```
