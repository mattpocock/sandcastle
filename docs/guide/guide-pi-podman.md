# Run Pi with Podman

By the end of this page, Pi runs with Podman, through [`pi()`](./agent-provider-api.md#pi) and [`podman()`](./sandboxes-podman.md#podman).

## Before you start

- [Run Sandcastle with Pi](./guide-pi.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Podman](./guide-podman.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent pi --sandbox podman
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the Pi CLI, as [Run Sandcastle with Pi](./guide-pi.md#2-install-the-pi-cli) shows.

## The complete example

```typescript
// #region imports
import { run, pi } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: pi("claude-sonnet-4-6"),
  sandbox: podman(),
  promptFile: "./.sandcastle/prompt.md",
});
```
