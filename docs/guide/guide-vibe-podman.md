# Run Mistral Vibe with Podman

By the end of this page, Mistral Vibe runs with Podman, through [`vibe()`](./agent-provider-api.md#vibe) and [`podman()`](./sandboxes-podman.md#podman).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Podman](./guide-podman.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent vibe --sandbox podman
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the Mistral Vibe CLI, as [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli) shows.

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: podman(),
  promptFile: "./.sandcastle/prompt.md",
});
```
