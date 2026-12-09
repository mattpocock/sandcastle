# Run OpenCode with Podman

By the end of this page, OpenCode runs with Podman, through [`opencode()`](./agent-provider-api.md#opencode) and [`podman()`](./sandboxes-podman.md#podman).

## Before you start

- [Run Sandcastle with OpenCode](./guide-opencode.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Podman](./guide-podman.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent opencode --sandbox podman
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the OpenCode CLI, as [Run Sandcastle with OpenCode](./guide-opencode.md#2-install-the-opencode-cli) shows.

## The complete example

```typescript
// #region imports
import { run, opencode } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: opencode("opencode/big-pickle"),
  sandbox: podman(),
  promptFile: "./.sandcastle/prompt.md",
});
```
