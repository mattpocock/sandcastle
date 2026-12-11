# Run Mistral Vibe with Docker

By the end of this page, Mistral Vibe runs with Docker, through [`vibe()`](./agent-provider-api.md#vibe) and [`docker()`](./sandboxes-docker.md#docker).

## Before you start

- [Run Sandcastle with Mistral Vibe](./guide-vibe.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Docker](./guide-docker.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent vibe --sandbox docker
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the Mistral Vibe CLI, as [Run Sandcastle with Mistral Vibe](./guide-vibe.md#2-install-the-mistral-vibe-cli) shows.

## The complete example

```typescript
// #region imports
import { run, vibe } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: vibe("mistral-large-4-0"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```
