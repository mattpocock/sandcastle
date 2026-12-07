# Run GitHub Copilot CLI with Seatbelt on macOS

By the end of this page, GitHub Copilot CLI runs with Seatbelt on macOS, through [`copilot()`](./agent-provider-api.md#copilot) and [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt).

## Before you start

- [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent copilot --sandbox seatbelt
```

## Where the agent's CLI comes from

The agent runs the GitHub Copilot CLI on your host. Install it there, as [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md#2-install-the-github-copilot-cli) shows.

## The complete example

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: copilot("claude-sonnet-5.5"),
  sandbox: seatbelt(),
  promptFile: "./.sandcastle/prompt.md",
});
```
