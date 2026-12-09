# Run Codex with Docker

By the end of this page, Codex runs with Docker, through [`codex()`](./agent-provider-api.md#codex) and [`docker()`](./sandboxes-docker.md#docker).

## Before you start

- [Run Sandcastle with Codex](./guide-codex.md): installing the agent's CLI, and its login.
- [Run Sandcastle with Docker](./guide-docker.md): the sandbox provider's setup and options.

## Run init

Run init from the root of your repo, with both providers:

```bash
npx @ai-hero/sandcastle init --agent codex --sandbox docker
```

Say yes when init offers to build the image.

## Where the agent's CLI comes from

The [image](./kinds-of-sandbox.md#image) init writes installs the Codex CLI, as [Run Sandcastle with Codex](./guide-codex.md#2-install-the-codex-cli) shows.

## The complete example

```typescript
// #region imports
import { run, codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
// #endregion

await run({
  agent: codex("gpt-5.4"),
  sandbox: docker(),
  promptFile: "./.sandcastle/prompt.md",
});
```
