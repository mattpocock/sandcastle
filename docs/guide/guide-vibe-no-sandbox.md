# Run Mistral Vibe without a sandbox

By the end of this page, Mistral Vibe runs without a sandbox, through [`vibe()`](./agent-provider-api.md#vibe) and [`noSandbox()`](./sandboxes-no-sandbox.md#nosandbox).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle without a sandbox](./guide-no-sandbox.md): the sandbox provider's setup and options.

## Where the agent's CLI comes from

The agent runs the Mistral Vibe CLI on your host. Install it there, as [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli) shows.

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: noSandbox(),
  promptFile: "./.sandcastle/prompt.md",
});
```
