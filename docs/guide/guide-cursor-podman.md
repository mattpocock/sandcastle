# Run Cursor with Podman

By the end of this page, Cursor runs with Podman, through [`cursor()`](./agent-provider-api.md#cursor) and [`podman()`](./sandboxes-podman.md#podman).

## Before you start

- [Run Sandcastle with Cursor](./guide-cursor.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Podman](./guide-podman.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent cursor --sandbox podman
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs Cursor's CLI, `agent`, as [Run Sandcastle with Cursor](./guide-cursor.md#2-install-the-cursor-cli) shows.

## The complete example

```typescript
// #region imports
import { run, cursor } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: cursor("composer-2"),
  sandbox: podman(),
  promptFile: "./.sandcastle/prompt.md",
});
```
