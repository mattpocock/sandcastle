# Run Claude Code with Podman

By the end of this page, Claude Code runs with Podman, through [`claudeCode()`](./agent-provider-api.md#claudecode) and [`podman()`](./sandboxes-podman.md#podman).

## Before you start

- [Run Sandcastle with Claude Code](./guide-claude-code.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Podman](./guide-podman.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent claude-code --sandbox podman
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the `claude` CLI, as [Run Sandcastle with Claude Code](./guide-claude-code.md#2-install-the-claude-code-cli) shows.

## The complete example

```typescript
// #region imports
import { run, claudeCode } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: podman(),
  promptFile: "./.sandcastle/prompt.md",
});
```
