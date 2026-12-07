# Run GitHub Copilot CLI with Docker

By the end of this page, GitHub Copilot CLI runs with Docker, through [`copilot()`](./agent-provider-api.md#copilot) and [`docker()`](./sandboxes-docker.md#docker).

## Before you start

- [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Docker](./guide-docker.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent copilot --sandbox docker
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the GitHub Copilot CLI, as [Run Sandcastle with GitHub Copilot CLI](./guide-copilot.md#2-install-the-github-copilot-cli) shows.

## The complete example

```typescript
// #region imports
import { run, copilot } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: copilot("claude-sonnet-4.5"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```
