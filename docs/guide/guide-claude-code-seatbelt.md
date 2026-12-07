# Run Claude Code with Seatbelt on macOS

By the end of this page, Claude Code runs with Seatbelt on macOS, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`seatbelt()`](./sandboxes-seatbelt.md#seatbelt).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Seatbelt on macOS](./guide-seatbelt.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent claude-code --sandbox seatbelt
```

## Where the agent's CLI comes from

The agent runs the `claude` CLI on your host. Install it there, as [Run Sandcastle with Claude Code](./guide-claude-code.md#2-install-the-claude-code-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
// #endregion

await run({
  agent: claudeCode("claude-opus-5-5"),
  sandbox: seatbelt(),
  promptFile: "./.sandcastle/prompt.md",
});
```
